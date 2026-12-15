"""SCRUM-282 « Tableau de bord : actions à traiter calculées » : un test par critère d'acceptation (CA1 à CA9), puis les
règles de chaque catégorie (RG40 à RG45), l'ordre et l'onglet à ouvrir (RG12, RG38) et GET /tableau-de-bord/actions
(401). Aujourd'hui : mardi 15/12/2026, 14 h 00 (Paris)."""

from datetime import date, datetime, time, timedelta
from unittest import mock

from django.test import Client
from django.utils import timezone

from quali_formation.envois import PARIS
from quali_formation.models import DemandeSignature, Envoi, Session
from quali_formation.tableau_de_bord_actions import actions_a_traiter_service
from quali_formation.test_tableau_de_bord import APRES_MIDI, TableauDeBordBase
from quali_formation.tests import connecter

MAINTENANT = datetime(2026, 12, 15, 14, 0, tzinfo=PARIS)
AUJOURD_HUI = MAINTENANT.date()
ORDRE = ['envois-echec', 'documents-manquants', 'envoi-retard', 'signatures-attente', 'emargement-cloturer',
         'sessions-peu-remplies']


class ActionsBase(TableauDeBordBase):
    def setUp(self):
        super().setUp()
        # Session de référence : passée, pleine (jamais « peu remplie »)
        self.reference = self.session(date(2026, 12, 7), date(2026, 12, 8), places=2, inscrits=2)

    @staticmethod
    def envoi(session, statut=Envoi.Statut.PROGRAMME, **autres):
        return Envoi.objects.create(session=session, date_envoi=autres.pop('date_envoi', date(2026, 12, 20)), heure_envoi=time(9),
                                    mode=Envoi.Mode.AUTOMATIQUE, statut=statut, **autres)

    @staticmethod
    def demande(session, statut=DemandeSignature.Statut.EN_ATTENTE, nom='Convention de formation'):
        return DemandeSignature.objects.create(session=session, reference='CONVENTION', nom_document=nom, version='Modèle d’origine',
                                               personne='ENTREPRISE', destinataire='HiTech Formation', statut=statut,
                                               reglages={}, yousign_id='ys-1', fichier=b'%PDF')

    def ouvrir(self, feuille, cloturee=False):
        feuille.ouverte_le = timezone.now()
        if cloturee:
            feuille.cloturee_le = timezone.now()
        feuille.save()
        return feuille

    def actions(self, compte=None):
        return actions_a_traiter_service.actions(compte or self.compte, maintenant=MAINTENANT)

    def categorie(self, code, compte=None):
        return next(c for c in self.actions(compte)['categories'] if c['code'] == code)

    def nombres(self, compte=None):
        return {c['code']: c['nombre'] for c in self.actions(compte)['categories'] if c['nombre']}


class CriteresTests(ActionsBase):
    # CA1 : 2 envois NON_ENVOYE -> « 2 Envois en échec », en premier
    def test_ca1_envois_en_echec_en_premier(self):
        self.envoi(self.reference, Envoi.Statut.NON_ENVOYE, motif_non_envoi='Adresse e-mail invalide')
        self.envoi(self.reference, Envoi.Statut.NON_ENVOYE, nom_plan='Convocation')
        self.demande(self.reference)
        resultat = self.actions()
        self.assertEqual([c['code'] for c in resultat['categories']], ORDRE)
        self.assertEqual(resultat['categories'][0]['nombre'], 2)
        self.assertEqual([e['detail'] for e in resultat['categories'][0]['elements']], ['Adresse e-mail invalide', 'Envoi non parti'])

    # CA2 : envoi sans document, date conseillée dépassée -> seulement dans « Documents manquants »
    def test_ca2_document_manquant_pas_aussi_en_retard(self):
        self.envoi(self.reference, attente=Envoi.Attente.DOCUMENT, nom_plan='Convention de formation',
                   date_conseillee=date(2026, 12, 1), reporte_lendemain=True)
        self.assertEqual(self.nombres(), {'documents-manquants': 1})

    # CA3 : total = somme des lignes, sans doublon
    def test_ca3_total_somme_des_lignes(self):
        self.envoi(self.reference, Envoi.Statut.NON_ENVOYE)
        self.envoi(self.reference, attente=Envoi.Attente.DOCUMENT, date_conseillee=date(2026, 12, 1))
        self.envoi(self.reference, date_conseillee=date(2026, 12, 10))
        self.demande(self.reference)
        self.ouvrir(self.feuille(self.reference, date(2026, 12, 14)))
        self.session(AUJOURD_HUI + timedelta(days=10), AUJOURD_HUI + timedelta(days=11), places=10, inscrits=1)
        resultat = self.actions()
        self.assertEqual(self.nombres(), {code: 1 for code in ORDRE})
        self.assertEqual(resultat['total'], 6)
        self.assertEqual(resultat['total'], sum(c['nombre'] for c in resultat['categories']))

    # CA4 : convention Yousign en attente -> « Signatures en attente » ; signée -> disparaît
    def test_ca4_signature_en_attente_puis_signee(self):
        demande = self.demande(self.reference)
        self.assertEqual(self.nombres(), {'signatures-attente': 1})
        for statut in (DemandeSignature.Statut.OUVERTE, DemandeSignature.Statut.A_SIGNER_PAR_VOUS):
            DemandeSignature.objects.filter(pk=demande.pk).update(statut=statut)
            self.assertEqual(self.nombres(), {'signatures-attente': 1})
        DemandeSignature.objects.filter(pk=demande.pk).update(statut=DemandeSignature.Statut.SIGNEE)
        self.assertEqual(self.nombres(), {})

    # CA5 : feuille ouverte d'une demi-journée terminée -> « Émargement à clôturer » ; clôturée -> disparaît
    def test_ca5_emargement_a_cloturer_puis_cloture(self):
        feuille = self.ouvrir(self.feuille(self.reference, date(2026, 12, 8), APRES_MIDI))
        element = self.categorie('emargement-cloturer')['elements'][0]
        self.assertEqual((element['nom'], element['detail'], element['onglet']), ('Émargement du 08/12/2026', 'Après-midi', 'emargement'))
        self.ouvrir(feuille, cloturee=True)
        self.assertEqual(self.nombres(), {})

    # CA6 : début dans 20 jours, 10 places, 4 apprenants -> « Sessions peu remplies » ; sans nombre de places -> ignorée
    def test_ca6_session_peu_remplie(self):
        session = self.session(AUJOURD_HUI + timedelta(days=20), AUJOURD_HUI + timedelta(days=22), places=10, inscrits=4)
        self.session(AUJOURD_HUI + timedelta(days=20), AUJOURD_HUI + timedelta(days=22), places=None, inscrits=1)
        element = self.categorie('sessions-peu-remplies')['elements'][0]
        self.assertEqual(self.nombres(), {'sessions-peu-remplies': 1})
        self.assertEqual((element['session']['id'], element['detail'], element['onglet'], element['lien']),
                         (session.pk, '4 inscrits sur 10 places', 'apercu', f'/sessions/{session.pk}'))

    # CA7 : session annulée -> aucune de ses actions n'est comptée
    def test_ca7_session_annulee(self):
        annulee = self.session(AUJOURD_HUI + timedelta(days=5), AUJOURD_HUI + timedelta(days=6), places=10, inscrits=1,
                               statut=Session.Statut.ANNULEE)
        self.envoi(annulee, Envoi.Statut.NON_ENVOYE)
        self.envoi(annulee, attente=Envoi.Attente.DOCUMENT)
        self.envoi(annulee, reporte_lendemain=True)
        self.demande(annulee)
        self.ouvrir(self.feuille(annulee, date(2026, 12, 14)))
        self.assertEqual(self.actions()['total'], 0)

    # CA8 : données d'un autre organisme -> jamais comptées
    def test_ca8_autre_organisme(self):
        autre = connecter(Client(), email='autre@centre.fr')
        formation = self.creer_formation(autre, 'FOR-2026-002')
        session = self.session(AUJOURD_HUI + timedelta(days=5), AUJOURD_HUI + timedelta(days=6), places=10, inscrits=1,
                               formation=formation)
        self.envoi(session, Envoi.Statut.NON_ENVOYE)
        self.demande(session)
        self.assertEqual(self.actions()['total'], 0)
        self.assertEqual(self.actions(compte=autre)['total'], 3)  # l'autre centre voit les siennes

    # CA9 : aucune action -> total 0, toutes les catégories à 0 (l'écran affiche « Tout est à jour »)
    def test_ca9_aucune_action(self):
        resultat = self.actions()
        self.assertEqual(resultat['total'], 0)
        self.assertEqual([(c['code'], c['nombre'], c['elements']) for c in resultat['categories']], [(code, 0, []) for code in ORDRE])


class ReglesTests(ActionsBase):
    def test_rg40_envois_annules_ou_partis_non_comptes(self):
        self.envoi(self.reference, Envoi.Statut.ANNULE)
        self.envoi(self.reference, Envoi.Statut.ENVOYE, date_conseillee=date(2026, 12, 1))
        self.assertEqual(self.nombres(), {})

    def test_rg42_retard_date_conseillee_depassee_ou_reporte(self):
        self.envoi(self.reference, date_conseillee=date(2026, 12, 14), nom_plan='Convocation')  # hier : en retard
        self.envoi(self.reference, date_conseillee=AUJOURD_HUI)  # aujourd'hui : pas encore en retard
        self.envoi(self.reference, date_conseillee=date(2026, 12, 20))
        self.envoi(self.reference, reporte_lendemain=True)  # reporté par l'application
        self.envoi(self.reference, attente=Envoi.Attente.QUESTIONNAIRE, date_conseillee=date(2026, 12, 1))  # pas son document
        elements = self.categorie('envoi-retard')['elements']
        self.assertEqual([(e['nom'], e['detail']) for e in elements],
                         [('Convocation', 'Date conseillée : 14/12/2026'), ('Envoi', 'Date conseillée dépassée')])
        self.assertEqual({e['onglet'] for e in elements}, {'documents'})

    def test_rg44_feuille_pas_terminee_ou_jamais_ouverte_non_comptee(self):
        self.ouvrir(self.feuille(self.reference, AUJOURD_HUI))  # matin, fini à 12 h 30 : à clôturer
        self.ouvrir(self.feuille(self.reference, AUJOURD_HUI, APRES_MIDI))  # finit à 17 h 00 : pas encore
        self.feuille(self.reference, date(2026, 12, 14))  # jamais ouverte
        self.assertEqual(self.nombres(), {'emargement-cloturer': 1})
        self.assertEqual(self.categorie('emargement-cloturer')['elements'][0]['detail'], 'Matin')

    def test_rg45_sessions_peu_remplies_bornes(self):
        self.session(AUJOURD_HUI, AUJOURD_HUI, places=10, inscrits=4)  # commence aujourd'hui : comptée
        self.session(AUJOURD_HUI + timedelta(days=30), AUJOURD_HUI + timedelta(days=31), places=10, inscrits=0)  # dans 30 jours
        self.session(AUJOURD_HUI + timedelta(days=31), AUJOURD_HUI + timedelta(days=32), places=10, inscrits=0)  # trop loin
        self.session(AUJOURD_HUI + timedelta(days=5), AUJOURD_HUI + timedelta(days=6), places=10, inscrits=5)  # 50 % : non
        self.session(AUJOURD_HUI - timedelta(days=1), AUJOURD_HUI + timedelta(days=1), places=10, inscrits=0)  # commencée
        self.assertEqual([e['detail'] for e in self.categorie('sessions-peu-remplies')['elements']],
                         ['4 inscrits sur 10 places', '0 inscrit sur 10 places'])

    def test_rg12_elements_session_et_onglet(self):
        self.envoi(self.reference, Envoi.Statut.NON_ENVOYE, nom_plan='Convocation')
        self.demande(self.reference, nom='Contrat de formation')
        echec = self.categorie('envois-echec')['elements'][0]
        self.assertEqual(echec, {'session': {'id': self.reference.pk, 'intitule': 'Excel avancé', 'date_debut': '2026-12-07',
                                             'date_fin': '2026-12-08'},
                                 'nom': 'Convocation', 'detail': 'Envoi non parti', 'onglet': 'documents',
                                 'lien': f'/sessions/{self.reference.pk}'})
        signature = self.categorie('signatures-attente')['elements'][0]
        self.assertEqual((signature['nom'], signature['detail'], signature['onglet']), ('Contrat de formation', 'HiTech Formation', 'documents'))

    def test_rg37_sans_periode_ni_parametre(self):
        self.envoi(self.reference, Envoi.Statut.NON_ENVOYE, date_envoi=date(2025, 1, 6))  # bien avant toute période
        self.assertEqual(self.nombres(), {'envois-echec': 1})

    def test_feuille_du_matin_et_heure_de_paris(self):
        self.ouvrir(self.feuille(self.reference, AUJOURD_HUI))
        juste_avant = datetime(2026, 12, 15, 12, 29, tzinfo=PARIS)
        self.assertEqual(actions_a_traiter_service.actions(self.compte, maintenant=juste_avant)['total'], 0)
        self.assertEqual(self.actions()['total'], 1)


@mock.patch('quali_formation.tableau_de_bord.heure_actuelle', return_value=MAINTENANT)
class ApiTests(ActionsBase):
    def test_get_actions(self, _heure):
        self.envoi(self.reference, Envoi.Statut.NON_ENVOYE)
        reponse = self.client.get('/tableau-de-bord/actions')
        self.assertEqual(reponse.status_code, 200)
        corps = reponse.json()
        self.assertEqual(corps['total'], 1)
        self.assertEqual([c['code'] for c in corps['categories']], ORDRE)

    def test_non_connecte_401(self, _heure):
        reponse = Client().get('/tableau-de-bord/actions')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (401, 'NON_CONNECTE'))

    def test_centre_non_renseigne_403(self, _heure):
        client = Client()
        connecter(client, email='nouveau@centre.fr', centre=False)
        self.assertEqual(client.get('/tableau-de-bord/actions').status_code, 403)

