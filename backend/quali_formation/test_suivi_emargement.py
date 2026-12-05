"""SCRUM-270 (E6) : suivi en direct, retards et départs anticipés (RG-E15 à RG-E18, RG-E22, RG-E29). Un test par
critère d'acceptation (CA1 à CA5), puis le statut unique, le départ (contrôles, trace, formateur) et la sécurité.
L'heure est simulée (emargement.maintenant) ; les apprenants signent par leur lien personnel (SCRUM-269)."""

import json

from django.core import mail
from django.test import Client

from quali_formation.emargement import RETIRE, en_retard, statut_apprenant
from quali_formation.models import ModificationEmargement, Session, SignatureApprenant
from quali_formation.test_emargement import LUNDI, a
from quali_formation.test_lien_emargement import LienBase
from quali_formation.tests import connecter


class SuiviBase(LienBase):
    def setUp(self):
        super().setUp()
        self.ouvrir_matin()  # lancée à 9 h 00, début 9 h 00, fin 12 h 30

    def signer_a(self, apprenant, heure, minute):
        self.heure(a(LUNDI, heure, minute))
        self.envoyer(apprenant)
        reponse = self.signer(self.lien_recu(apprenant.email))
        self.assertEqual(reponse.status_code, 200, reponse.content)

    def suivi(self, client=None):
        return (client or self.client).get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/suivi')

    def depart(self, apprenant, heure, client=None):
        return (client or self.client).put(
            f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{apprenant.pk}/depart',
            json.dumps({'heure': heure}), content_type='application/json')

    def chemin_formateur(self):
        self.matin.refresh_from_db()
        chemin = self.client.get(f'/sessions/{self.session.pk}/formateurs/{self.matin.formateur.pk}/lien').json()['chemin']
        return chemin.rsplit('/', 1)[-1]


class CriteresTests(SuiviBase):
    def test_ca1_le_compteur_et_les_statuts_suivent_les_signatures(self):
        avant = self.suivi().json()
        self.assertEqual((avant['signes'], avant['attendus'], avant['statut']), (0, 2, 'EN_COURS'))
        self.assertEqual([ap['statut_libelle'] for ap in avant['apprenants']], ['En attente', 'En attente'])
        self.signer_a(self.paul, 9, 4)
        apres = self.suivi().json()
        self.assertEqual(apres['signes'], 1)
        paul = next(ap for ap in apres['apprenants'] if ap['id'] == self.paul.pk)
        self.assertEqual((paul['statut'], paul['statut_libelle'], paul['signe_a']), ('PRESENT', 'Présent', '9h04'))
        # Ni modèle ni signatures dessinées en trop : seulement ce qui change
        self.assertEqual(set(apres), {'id', 'statut', 'statut_libelle', 'signes', 'attendus', 'apprenants'})
        # Écran du formateur : même suivi par son lien
        formateur = Client().get(f'/emargement/formateur/{self.chemin_formateur()}/feuilles/{self.matin.pk}/suivi')
        self.assertEqual(formateur.json()['signes'], 1)

    def test_ca2_signature_apres_le_seuil_retard_arrive_a(self):
        self.signer_a(self.paul, 9, 15)  # dans le seuil (15 min) : Présent
        self.signer_a(self.ines, 10, 12)
        lignes = {ap['id']: ap for ap in self.suivi().json()['apprenants']}
        self.assertEqual(lignes[self.paul.pk]['statut_libelle'], 'Présent')
        self.assertEqual((lignes[self.ines.pk]['statut'], lignes[self.ines.pk]['statut_libelle']),
                         ('RETARD', 'Retard · arrivé à 10 h 12'))

    def test_ca2_une_minute_apres_le_seuil_et_avant_le_debut(self):
        self.signer_a(self.paul, 9, 16)
        self.assertTrue(SignatureApprenant.objects.get(apprenant=self.paul).en_retard)
        # Signer avant le début compte comme Présent ; pile au seuil aussi (« plus de » 15 minutes)
        self.assertFalse(en_retard(self.matin, a(LUNDI, 8, 50)))
        self.assertFalse(en_retard(self.matin, a(LUNDI, 9, 15)))
        self.assertTrue(en_retard(self.matin, a(LUNDI, 9, 16)))

    def test_ca3_depart_seulement_pour_un_apprenant_qui_a_signe_entre_sa_signature_et_la_fin(self):
        refus = self.depart(self.paul, '11:00')
        self.assertEqual((refus.status_code, refus.json()['detail']),
                         (400, 'Indiquez un départ seulement pour un apprenant qui a signé.'))
        self.signer_a(self.paul, 9, 4)
        for heure in ('09:00', '09:04', '12:30', '13:00'):
            with self.subTest(heure=heure):
                reponse = self.depart(self.paul, heure)
                self.assertEqual((reponse.status_code, reponse.json()['detail']),
                                 (400, 'L’heure de départ doit être après son arrivée (9 h 04) et avant la fin (12 h 30).'))
        self.assertEqual(self.depart(self.paul, 'midi').json()['code'], 'HEURE_INVALIDE')
        ok = self.depart(self.paul, '11:30')
        self.assertEqual((ok.status_code, ok.json()['message']), (200, 'Paul Garnier : parti à 11 h 30.'))
        paul = next(ap for ap in self.suivi().json()['apprenants'] if ap['id'] == self.paul.pk)
        self.assertEqual((paul['statut'], paul['statut_libelle'], paul['depart_libelle']),
                         ('PARTI', 'Présent', 'Parti à 11 h 30'))

    def test_ca3_pas_de_depart_apres_la_cloture(self):
        self.signer_a(self.paul, 9, 4)
        self.depart(self.paul, '11:30')
        self.matin.refresh_from_db()
        self.matin.cloturee_le = a(LUNDI, 12, 40)
        self.matin.save()
        for heure in ('11:00', None):
            reponse = self.depart(self.paul, heure)
            self.assertEqual((reponse.status_code, reponse.json()['detail']),
                             (400, 'La demi-journée est clôturée : le départ ne peut plus changer.'))
        self.assertEqual(SignatureApprenant.objects.get(apprenant=self.paul).depart.strftime('%H:%M'), '11:30')

    def test_ca4_aucune_route_pour_marquer_present_ni_signer_a_la_place(self):
        base = f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.paul.pk}'
        for methode, url, corps in (('post', f'{base}/signer', {'signature': 'x'}), ('post', f'{base}/present', {}),
                                    ('put', f'{base}/statut', {'statut': 'PRESENT'}), ('patch', f'{base}/', {})):
            with self.subTest(url=url):
                reponse = getattr(self.client, methode)(url, json.dumps(corps), content_type='application/json')
                self.assertIn(reponse.status_code, (404, 405))
        # Un départ ne crée jamais de signature
        self.assertEqual(self.depart(self.paul, '11:00').json()['code'], 'PAS_SIGNE')
        self.assertFalse(SignatureApprenant.objects.exists())
        self.assertEqual(self.suivi().json()['signes'], 0)

    def test_ca5_le_seuil_de_retard_des_parametres_est_utilise(self):
        self.org.emargement_retard_minutes = 5
        self.org.save()
        self.signer_a(self.paul, 9, 6)
        self.org.emargement_retard_minutes = 30
        self.org.save()
        self.signer_a(self.ines, 9, 20)
        lignes = {ap['id']: ap['statut'] for ap in self.suivi().json()['apprenants']}
        self.assertEqual(lignes, {self.paul.pk: 'RETARD', self.ines.pk: 'PRESENT'})
        # Décision BA : figé à la signature, le nouveau seuil ne change pas Paul
        self.assertTrue(SignatureApprenant.objects.get(apprenant=self.paul).en_retard)

    def test_ca5_seuil_compte_depuis_les_horaires_modifies_de_la_demi_journee(self):
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')
        self.client.post(f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}/horaires',
                         json.dumps({'heure_debut': '14:00', 'heure_fin': '17:00', 'modalite': 'PRESENTIEL',
                                     'salle': 'Lyon', 'prevenir': False}), content_type='application/json')
        self.heure(a(LUNDI, 13, 50))
        self.assertEqual(self.lancer(apres_midi).status_code, 200)
        self.heure(a(LUNDI, 14, 10))
        self.envoyer(self.paul, apres_midi)
        self.signer(self.lien_recu('paul@exemple.fr'))
        self.assertFalse(SignatureApprenant.objects.get(feuille=apres_midi).en_retard)  # 14 h 10 < 14 h 00 + 15 min


class DepartTests(SuiviBase):
    def test_modifier_puis_retirer_le_depart_trace_qui_et_quand(self):
        self.signer_a(self.paul, 9, 4)
        self.depart(self.paul, '11:30')
        self.depart(self.paul, '12:00')
        retire = self.depart(self.paul, None)
        self.assertEqual(retire.json()['message'], 'Départ de Paul Garnier retiré.')
        self.assertIsNone(SignatureApprenant.objects.get(apprenant=self.paul).depart)
        textes = [(m['texte'], m['par']) for m in retire.json()['modifications']]
        self.assertEqual(textes[-3:], [('Paul Garnier · départ indiqué : 11h30', 'camille@organisme.fr'),
                                       ('Paul Garnier · départ indiqué : 12h00', 'camille@organisme.fr'),
                                       ('Paul Garnier · départ retiré', 'camille@organisme.fr')])
        paul = next(ap for ap in retire.json()['apprenants'] if ap['id'] == self.paul.pk)
        self.assertEqual((paul['statut'], paul['depart']), ('PRESENT', None))

    def test_depart_par_l_ecran_du_formateur(self):
        self.signer_a(self.paul, 9, 4)
        url = (f'/emargement/formateur/{self.chemin_formateur()}/feuilles/{self.matin.pk}/apprenants/{self.paul.pk}'
               f'/depart')
        reponse = Client().put(url, json.dumps({'heure': '10:45'}), content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['message']), (200, 'Paul Garnier : parti à 10 h 45.'))
        trace = ModificationEmargement.objects.get(action='DEPART')
        self.assertIsNone(trace.par)
        self.assertEqual(trace.formateur, self.matin.formateur)
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/').json()
        self.assertTrue(detail['modifications'][-1]['par'].endswith('(formateur)'))

    def test_quarts_d_heure_proposes_apres_l_arrivee_et_avant_la_fin(self):
        self.signer_a(self.paul, 11, 50)
        paul = next(ap for ap in self.suivi().json()['apprenants'] if ap['id'] == self.paul.pk)
        self.assertEqual(paul['heures_depart'], ['12:00', '12:15'])

    def test_depart_avant_le_lancement_impossible_et_autre_organisme(self):
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')
        url = f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}/apprenants/{self.paul.pk}/depart'
        self.assertEqual(self.client.put(url, json.dumps({'heure': '15:00'}), content_type='application/json')
                         .json()['code'], 'DEPART_IMPOSSIBLE')
        autre = Client()
        connecter(autre, email='autre@centre.fr')
        self.assertEqual(self.depart(self.paul, '11:00', client=autre).status_code, 404)
        self.assertEqual(self.suivi(client=autre).status_code, 404)
        self.assertEqual(self.suivi(client=Client()).status_code, 401)
        self.assertEqual(self.depart(self.paul, '11:00', client=Client()).status_code, 401)


class StatutUniqueTests(SuiviBase):
    def test_statuts_avant_lancement_retire_et_absent(self):
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')
        self.assertEqual(statut_apprenant(apres_midi, None)['statut'], None)  # à lancer : pas de pastille
        self.assertEqual(statut_apprenant(apres_midi, None, retire=True)['statut'], RETIRE)
        self.matin.refresh_from_db()
        self.matin.cloturee_le = a(LUNDI, 12, 40)
        self.matin.save()
        self.assertEqual(statut_apprenant(self.matin, None)['statut_libelle'], 'Absent')

    def test_distance_meme_regle_de_retard(self):
        Session.objects.filter(pk=self.session.pk).update(modalite=Session.Modalite.DISTANCIEL)
        self.heure(a(LUNDI, 13, 30))
        apres_midi = self.feuille(periode='APRES_MIDI')
        self.lancer(apres_midi)
        self.heure(a(LUNDI, 14, 0))
        mail.outbox.clear()
        self.envoyer(self.paul, apres_midi)
        self.signer(self.lien_recu('paul@exemple.fr'))
        self.assertTrue(SignatureApprenant.objects.get(feuille=apres_midi).en_retard)  # 14 h 00 > 13 h 30 + 15 min

    def test_pas_de_donnees_personnelles_dans_les_journaux(self):
        self.signer_a(self.paul, 9, 4)
        with self.assertLogs('quali_formation', level='DEBUG') as logs:
            self.depart(self.paul, '11:30')
            self.suivi()
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        for secret in ('Garnier', 'paul@exemple.fr', '11:30', '11h30'):
            self.assertNotIn(secret, journal)
        self.assertIn('Départ anticipé indiqué', journal)
