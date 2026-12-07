"""Émargement, lot A : SCRUM-263 (feuilles, statuts, consultation, paramètres), SCRUM-264 (lien et écran du formateur),
SCRUM-265 (lancement avec signature du formateur, QR code). L'heure est simulée (emargement.maintenant)."""

import base64
import json
from datetime import date, datetime, time
from unittest import mock

from django.core import mail, signing
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from quali_formation import emargement
from quali_formation.models import (
    Apprenant,
    FeuilleEmargement,
    Formateur,
    Formation,
    Session,
    Utilisateur,
)
from quali_formation.tests import connecter

CLE = 'cle-de-test-emargement'
# Image PNG minimale (en-tête PNG + données) : une signature dessinée
SIGNATURE = 'data:image/png;base64,' + base64.b64encode(b'\x89PNG\r\n\x1a\n' + b'\x00' * 40).decode()
# Lundi 7 décembre 2026 -> vendredi 11 décembre, puis lundi 14 (le week-end n'a pas de feuille)
LUNDI = date(2026, 12, 7)


def a(jour, heure, minute=0):
    return timezone.make_aware(datetime.combine(jour, time(heure, minute)))


@override_settings(EMARGEMENT_CLE_LIENS=CLE, ENVOI_EMAILS_ACTIF=True, ADRESSE_FRONTEND='https://ecran.test')
class Base(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.org = self.compte.organisme
        self.org.email_envoi = 'contact@centre.fr'
        self.org.numero_declaration_activite = '11755555555'
        self.org.save()
        self.formation = Formation.objects.create(reference='F-1', intitule='Excel intermédiaire', proprietaire=self.compte)
        self.zoe = self.formateur('Zoé', 'Vidal')
        self.nadia = self.formateur('Nadia', 'Benali')
        self.paul = Apprenant.objects.create(organisme=self.org, prenom='Paul', nom='Garnier', email='paul@exemple.fr')
        self.ines = Apprenant.objects.create(organisme=self.org, prenom='Inès', nom='Moreau', email='ines@exemple.fr')
        self.session = Session.objects.create(formation=self.formation, date_debut=LUNDI, date_fin=date(2026, 12, 14),
                                              lieu='Lyon, salle A')
        self.session.formateurs.add(self.zoe, self.nadia)
        self.session.apprenants.add(self.paul, self.ines)
        self.heure(a(LUNDI, 8))

    def formateur(self, prenom, nom):
        return Formateur.objects.create(organisme=self.org, prenom=prenom, nom=nom, email=f'{prenom.lower()}@exemple.fr')

    def heure(self, moment):
        patch = mock.patch.object(emargement, 'maintenant', return_value=timezone.localtime(moment))
        patch.start()
        self.addCleanup(patch.stop)

    def lister(self, client=None):
        reponse = (client or self.client).get(f'/sessions/{self.session.pk}/emargement/')
        self.assertEqual(reponse.status_code, 200, reponse.content)
        return reponse.json()['feuilles']

    def feuille(self, jour=LUNDI, periode='MATIN'):
        self.lister()
        return FeuilleEmargement.objects.get(session=self.session, date=jour, periode=periode)

    def lancer(self, feuille, signature=SIGNATURE):
        return self.client.post(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/lancer',
                                json.dumps({'signature': signature}), content_type='application/json')


class FeuillesTests(Base):
    def test_rg_e02_deux_feuilles_par_jour_ouvre_sans_le_week_end(self):
        feuilles = self.lister()
        self.assertEqual(len(feuilles), 12)  # 6 jours de semaine × matin et après-midi
        self.assertNotIn('2026-12-12', {f['date'] for f in feuilles})
        self.assertNotIn('2026-12-13', {f['date'] for f in feuilles})
        matin, apres_midi = feuilles[0], feuilles[1]
        self.assertEqual((matin['periode_libelle'], matin['heure_debut'], matin['heure_fin']), ('Matin', '9h00', '12h30'))
        self.assertEqual((apres_midi['periode_libelle'], apres_midi['heure_debut']), ('Après-midi', '13h30'))

    def test_rg_e03_un_seul_formateur_le_premier_par_ordre_alphabetique(self):
        self.assertEqual({f['formateur'] for f in self.lister()}, {'Nadia Benali'})

    def test_rg_e46_lieu_et_apprenants_attendus(self):
        feuille = self.lister()[0]
        self.assertEqual((feuille['lieu'], feuille['attendus'], feuille['signes']), ('En salle · Lyon, salle A', 2, 0))
        self.session.modalite = Session.Modalite.DISTANCIEL
        self.session.save()
        self.assertEqual(self.lister()[0]['lieu'], 'À distance (classe virtuelle)')

    def test_rg_e15_statuts(self):
        feuilles = {(f['date'], f['periode']): f['statut'] for f in self.lister()}
        self.assertEqual(feuilles[('2026-12-07', 'MATIN')], 'A_LANCER')  # le jour prévu
        self.assertEqual(feuilles[('2026-12-08', 'MATIN')], 'A_VENIR')
        matin = self.feuille()
        self.assertEqual(emargement.statut(matin, a(LUNDI, 12, 30)), 'NON_EMARGEE')  # pas ouverte à l'heure de fin
        self.assertEqual(emargement.statut(matin, a(date(2026, 12, 8), 8)), 'NON_EMARGEE')
        matin.ouverte_le = a(LUNDI, 9)
        self.assertEqual(emargement.statut(matin, a(LUNDI, 15)), 'EN_COURS')
        matin.cloturee_le = a(LUNDI, 12)
        self.assertEqual(emargement.statut(matin, a(LUNDI, 15)), 'CLOTUREE')

    def test_rg_e35_les_feuilles_pas_lancees_suivent_la_session(self):
        lancee = self.feuille()
        lancee.ouverte_le = a(LUNDI, 9)
        lancee.save()
        self.session.date_debut, self.session.date_fin = date(2026, 12, 7), date(2026, 12, 8)
        self.session.lieu = 'Paris'
        self.session.save()
        self.session.formateurs.remove(self.nadia)
        feuilles = self.lister()
        self.assertEqual(len(feuilles), 4)
        lancee.refresh_from_db()
        self.assertEqual((lancee.lieu, lancee.formateur), ('Lyon, salle A', self.nadia))  # lancée : ne change plus
        self.assertEqual(feuilles[1]['lieu'], 'En salle · Paris')
        self.assertEqual(feuilles[1]['formateur'], 'Zoé Vidal')

    def test_rg_e47_feuille_en_consultation(self):
        feuille = self.feuille()
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/').json()
        self.assertEqual((detail['formation'], detail['date_libelle'], detail['organisme']['nda']),
                         ('Excel intermédiaire', '07/12/2026', '11755555555'))
        self.assertEqual([(a['nom'], a['signature']) for a in detail['apprenants']],
                         [('Paul Garnier', None), ('Inès Moreau', None)])
        self.assertIsNone(detail['signature_formateur'])

    def test_securite_401_404(self):
        self.assertEqual(Client().get(f'/sessions/{self.session.pk}/emargement/').status_code, 401)
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        self.assertEqual(autre.get(f'/sessions/{self.session.pk}/emargement/').status_code, 404)
        feuille = self.feuille()
        self.assertEqual(autre.get(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/').status_code, 404)
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/emargement/999999/').status_code, 404)


class ParametresTests(Base):
    def test_rg_e34_valeurs_par_defaut_et_enregistrement(self):
        self.assertEqual(self.client.get('/organisme/emargement/').json(), {
            'retard_minutes': 15, 'rappel_minutes': 10, 'alerte_absences': 2, 'avis_absence': True,
            'prevenir_entreprise': False, 'matin_debut': '9h00', 'matin_fin': '12h30', 'apres_midi_debut': '13h30',
            'apres_midi_fin': '17h00'})
        reponse = self.client.put('/organisme/emargement/', json.dumps({'retard_minutes': 30, 'rappel_minutes': 0,
                                                                         'prevenir_entreprise': True,
                                                                         'matin_debut': '8:30'}),
                                  content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        self.org.refresh_from_db()
        self.assertEqual((self.org.emargement_retard_minutes, self.org.emargement_rappel_minutes,
                          self.org.emargement_prevenir_entreprise, self.org.emargement_matin_debut),
                         (30, 0, True, time(8, 30)))
        self.assertEqual(self.lister()[0]['heure_debut'], '8h30')  # les feuilles pas lancées suivent

    def test_tous_les_reglages_en_une_fois_fin_apres_le_debut(self):
        # « Enregistrer » de Paramètres › Émargement envoie tous les réglages ; une fin pas après le début est refusée
        # et rien n'est enregistré
        reglages = {'retard_minutes': 5, 'rappel_minutes': 15, 'alerte_absences': 3, 'prevenir_entreprise': True,
                    'matin_debut': '08:00', 'matin_fin': '12:00', 'apres_midi_debut': '14:00', 'apres_midi_fin': '14:00'}
        reponse = self.client.put('/organisme/emargement/', json.dumps(reglages), content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'HORAIRES_INVALIDES'))
        self.assertEqual(reponse.json()['detail'], 'L’heure de fin doit être après l’heure de début.')
        self.org.refresh_from_db()
        self.assertEqual((self.org.emargement_retard_minutes, self.org.emargement_matin_debut), (15, time(9, 0)))
        reponse = self.client.put('/organisme/emargement/', json.dumps({**reglages, 'apres_midi_fin': '17:30'}),
                                  content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual({k: reponse.json()[k] for k in ('retard_minutes', 'alerte_absences', 'matin_debut', 'apres_midi_fin')},
                         {'retard_minutes': 5, 'alerte_absences': 3, 'matin_debut': '8h00', 'apres_midi_fin': '17h30'})

    def test_refus(self):
        for donnees in ({'retard_minutes': 20}, {'rappel_minutes': True}, {'prevenir_entreprise': 'oui'},
                        {'matin_fin': '8:00'}, {'apres_midi_debut': 'midi'}):
            with self.subTest(donnees):
                reponse = self.client.put('/organisme/emargement/', json.dumps(donnees), content_type='application/json')
                self.assertEqual(reponse.status_code, 400)
        self.compte.role = Utilisateur.Role.UTILISATEUR
        self.compte.save()
        self.assertEqual(self.client.put('/organisme/emargement/', json.dumps({'retard_minutes': 5}),
                                         content_type='application/json').status_code, 403)
        self.assertEqual(self.client.get('/organisme/emargement/').status_code, 200)


class LienFormateurTests(Base):
    def lien(self, formateur=None):
        reponse = self.client.get(f'/sessions/{self.session.pk}/formateurs/{(formateur or self.nadia).pk}/lien')
        return reponse.json()['chemin'].rsplit('/', 1)[-1]

    def test_rg_e04_ecran_du_formateur_seulement_ses_demi_journees(self):
        self.lister()
        feuille = FeuilleEmargement.objects.filter(session=self.session).last()
        feuille.formateur = self.zoe
        feuille.save()
        ecran = Client().get(f'/emargement/formateur/{self.lien()}/').json()
        self.assertEqual((ecran['formation'], ecran['formateur'], len(ecran['feuilles'])),
                         ('Excel intermédiaire', 'Nadia Benali', 11))
        zoe = Client().get(f'/emargement/formateur/{self.lien(self.zoe)}/').json()
        self.assertEqual([f['id'] for f in zoe['feuilles']], [feuille.pk])
        self.assertEqual(Client().get(f'/emargement/formateur/{self.lien(self.zoe)}/feuilles/{feuille.pk - 1}/')
                         .status_code, 404)

    def test_rg_e04_lien_valable_de_la_veille_a_la_fin_de_la_session(self):
        lien = self.lien()
        with mock.patch.object(emargement, 'maintenant', return_value=timezone.localtime(a(date(2026, 12, 4), 8))):
            self.assertEqual(Client().get(f'/emargement/formateur/{lien}/').json()['detail'],
                             'Ce lien sera valable à partir du 06/12/2026.')
        for moment, statut in ((a(date(2026, 12, 6), 8), 200), (a(date(2026, 12, 5), 23), 404),
                               (a(date(2026, 12, 14), 20), 200), (a(date(2026, 12, 15), 8), 404)):
            with self.subTest(moment),                     mock.patch.object(emargement, 'maintenant', return_value=timezone.localtime(moment)):
                self.assertEqual(Client().get(f'/emargement/formateur/{lien}/').status_code, statut)

    def test_lien_falsifie_ou_formateur_retire(self):
        self.assertEqual(Client().get('/emargement/formateur/faux-lien/').json()['code'], 'LIEN_INVALIDE')
        lien = self.lien(self.zoe)
        self.session.formateurs.remove(self.zoe)
        self.assertEqual(Client().get(f'/emargement/formateur/{lien}/').status_code, 404)
        with override_settings(EMARGEMENT_CLE_LIENS='autre-cle'):
            self.assertEqual(Client().get(f'/emargement/formateur/{self.lien()}/').status_code, 200)
        self.assertEqual(Client().get(f'/emargement/formateur/{self.lien()}/').status_code, 200)

    def test_sans_cle_configuree_503(self):
        with override_settings(EMARGEMENT_CLE_LIENS=''):
            self.assertEqual(Client().get('/emargement/formateur/x/').json()['code'], 'EMARGEMENT_NON_CONFIGURE')
            self.assertEqual(emargement.envoyer_liens(self.session, [self.nadia]), 0)

    def test_lien_envoye_a_l_ajout_et_renvoye(self):
        nouveau = self.formateur('Hugo', 'Petit')
        reponse = self.client.post(f'/sessions/{self.session.pk}/formateurs/', json.dumps({'formateurs': [nouveau.pk,
                                                                                                         self.nadia.pk]}),
                                   content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        (email,) = mail.outbox  # seulement le formateur ajouté, pas celui déjà affecté
        self.assertEqual((email.to, email.from_email), (['hugo@exemple.fr'], 'contact@centre.fr'))
        self.assertIn('https://ecran.test/emargement/formateur/', email.body)
        self.assertIn('valable du 06/12/2026 au 14/12/2026', email.body)
        reponse = self.client.post(f'/sessions/{self.session.pk}/formateurs/{self.nadia.pk}/lien')
        self.assertEqual((reponse.status_code, len(mail.outbox), mail.outbox[1].to), (200, 2, ['nadia@exemple.fr']))

    def test_renvoyer_impossible_sans_adresse_du_centre(self):
        self.org.email_envoi = ''
        self.org.save()
        reponse = self.client.post(f'/sessions/{self.session.pk}/formateurs/{self.nadia.pk}/lien')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ENVOI_IMPOSSIBLE'))
        autre = self.formateur('Hugo', 'Petit')
        self.assertEqual(self.client.post(f'/sessions/{self.session.pk}/formateurs/{autre.pk}/lien').status_code, 404)
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/formateurs/{autre.pk}/lien').status_code, 404)

    def test_lien_envoye_a_la_creation_de_la_session(self):
        reponse = self.client.post('/sessions/', json.dumps({
            'formation': self.formation.pk, 'date_debut': '2027-01-11', 'date_fin': '2027-01-12', 'duree_heures': '14',
            'modalite': 'PRESENTIEL', 'lieu': 'Lyon', 'nombre_places': 8, 'formateurs': [self.zoe.pk],
            'apprenants': [self.paul.pk]}), content_type='application/json')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        self.assertEqual([m.to for m in mail.outbox], [['zoé@exemple.fr']])


class LancementTests(Base):
    def test_lancement_d_une_feuille_avec_formateur_ouvre_la_feuille(self):
        # PostgreSQL refusait de verrouiller la feuille en même temps que son formateur (facultatif) : « FOR UPDATE
        # cannot be applied to the nullable side of an outer join » -> erreur serveur au lancement. SQLite ignore ce
        # verrouillage : ce test n'échouait que sur PostgreSQL.
        feuille = self.feuille()
        self.assertIsNotNone(feuille.formateur)
        self.heure(a(LUNDI, 9))
        reponse = self.lancer(feuille)
        self.assertEqual((reponse.status_code, reponse.json()['statut']), (200, 'EN_COURS'), reponse.content)
        feuille.refresh_from_db()
        self.assertEqual((feuille.ouverte_le, feuille.formateur, feuille.signature_formateur),
                         (a(LUNDI, 9), self.nadia, SIGNATURE))

    def test_rg_e06_lancement_de_15_minutes_avant_le_debut_jusqu_a_la_fin(self):
        feuille = self.feuille()
        self.heure(a(LUNDI, 8, 44))
        reponse = self.lancer(feuille)
        self.assertEqual(reponse.json(), {**reponse.json(), 'code': 'LANCEMENT_TROP_TOT'})
        self.assertIn('à partir de 8h45', reponse.json()['detail'])
        self.heure(a(LUNDI, 8, 45))
        reponse = self.lancer(feuille)
        self.assertEqual((reponse.status_code, reponse.json()['statut']), (200, 'EN_COURS'))
        feuille.refresh_from_db()
        self.assertEqual((feuille.ouverture, feuille.ouverte_par, feuille.signature_formateur),
                         ('COMPTE', self.compte, SIGNATURE))
        self.assertEqual(self.lancer(feuille).status_code, 409)

    def test_trop_tot_un_autre_jour_et_trop_tard(self):
        mardi = self.feuille(date(2026, 12, 8))
        self.assertIn('le 08/12/2026', self.lancer(mardi).json()['detail'])
        self.heure(a(LUNDI, 12, 30))
        self.assertEqual(self.lancer(self.feuille()).json()['code'], 'LANCEMENT_TERMINE')

    def test_signature_obligatoire(self):
        self.heure(a(LUNDI, 9))
        for signature in ('', None, 'data:image/png;base64,pas-du-base64!', 'data:image/png;base64,'
                          + base64.b64encode(b'pas une image').decode(), 'data:image/jpeg;base64,AAAA'):
            with self.subTest(signature):
                reponse = self.lancer(self.feuille(), signature)
                self.assertEqual((reponse.status_code, reponse.json()['detail']),
                                 (400, 'Signez dans le cadre pour ouvrir la demi-journée.'))

    def test_sans_formateur(self):
        self.heure(a(LUNDI, 9))
        feuille = self.feuille()
        FeuilleEmargement.objects.filter(pk=feuille.pk).update(formateur=None, lieu='x')
        with mock.patch.object(emargement, 'synchroniser'):
            self.assertEqual(self.lancer(feuille).json()['code'], 'SANS_FORMATEUR')

    def test_par_le_lien_du_formateur_seulement_sa_feuille(self):
        self.heure(a(LUNDI, 9))
        feuille = self.feuille()
        lien = emargement.lien_formateur(self.session, self.nadia)
        reponse = Client().post(f'/emargement/formateur/{lien}/feuilles/{feuille.pk}/lancer',
                                json.dumps({'signature': SIGNATURE}), content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        feuille.refresh_from_db()
        self.assertEqual((feuille.ouverture, feuille.ouverte_par), ('LIEN', None))
        autre = emargement.lien_formateur(self.session, self.zoe)
        self.assertEqual(Client().get(f'/emargement/formateur/{autre}/feuilles/{feuille.pk}/qr').status_code, 404)
        self.assertEqual(Client().get(f'/emargement/formateur/{lien}/feuilles/{feuille.pk}/').json()['statut'],
                         'EN_COURS')

    def test_rien_de_personnel_ni_de_signature_dans_les_journaux(self):
        self.heure(a(LUNDI, 9))
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.lancer(self.feuille())
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        self.assertNotIn(SIGNATURE[30:60], journal)
        self.assertNotIn('Nadia', journal)
        self.assertIn('Demi-journée ouverte', journal)


class QrCodeTests(Base):
    def setUp(self):
        super().setUp()
        self.heure(a(LUNDI, 9))
        self.matin = self.feuille()

    def qr(self):
        return self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/qr')

    def scanner(self, jeton):
        return Client().get(f'/emargement/scan/{jeton}/')

    def test_rg_e07_pas_de_qr_code_avant_l_ouverture(self):
        self.assertEqual(self.qr().json()['code'], 'PAS_OUVERTE')

    def test_rg_e07_qr_code_de_la_demi_journee_renouvele_toutes_les_5_secondes(self):
        self.lancer(self.matin)
        qr = self.qr().json()
        self.assertEqual((qr['renouveler_dans'], qr['fin'], qr['signature_possible']), (5, '12h30', True))
        scan = self.scanner(qr['jeton'])
        self.assertEqual(scan.status_code, 200)
        page = scan.json()  # SCRUM-268 : puis l'étape du téléphone et le laissez-passer
        self.assertEqual((page['formation'], page['date_libelle'], page['periode_libelle'], page['heure_fin']),
                         ('Excel intermédiaire', '07/12/2026', 'Matin', '12h30'))

    def test_rg_e07_qr_code_expire(self):
        self.lancer(self.matin)
        jeton = self.qr().json()['jeton']
        with mock.patch('django.core.signing.time.time', return_value=timezone.now().timestamp() + 16):
            reponse = self.scanner(jeton)
        self.assertEqual((reponse.status_code, reponse.json()['detail']),
                         (410, 'Ce QR code a expiré. Scannez celui affiché à l’écran.'))

    def test_rg_e08_demi_journee_terminee(self):
        self.lancer(self.matin)
        jeton = self.qr().json()['jeton']
        self.heure(a(LUNDI, 12, 30))
        self.assertEqual(self.qr().json()['signature_possible'], False)
        reponse = self.scanner(jeton)
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (410, 'La demi-journée est terminée.'))

    def test_qr_code_falsifie_ou_d_une_feuille_pas_ouverte(self):
        self.assertEqual(self.scanner('faux').json()['code'], 'QR_INVALIDE')
        jeton = signing.dumps({'q': self.matin.pk}, key=CLE, salt=emargement.SEL_QR, compress=True)
        self.assertEqual(self.scanner(jeton).json()['code'], 'PAS_OUVERTE')
        autre_cle = signing.dumps({'q': self.matin.pk}, key='autre', salt=emargement.SEL_QR)
        self.assertEqual(self.scanner(autre_cle).status_code, 404)
