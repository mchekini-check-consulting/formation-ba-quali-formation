"""SCRUM-281 « Tableau de bord : taux de remplissage et de présence calculés selon la période » : un test par critère
d'acceptation (CA1 à CA10), puis les périodes (RG02, RG05), l'arrondi (RG19), les signatures qui ne comptent pas
(RG23, RG24) et GET /tableau-de-bord/indicateurs (401, 400). Aujourd'hui : mardi 15/12/2026, 14 h 00 (Paris)."""

from datetime import date, datetime, time
from unittest import mock

from django.test import Client, TestCase
from django.utils import timezone

from quali_formation.envois import PARIS
from quali_formation.models import (
    Apprenant,
    FeuilleEmargement,
    Formation,
    Session,
    SignatureApprenant,
)
from quali_formation.tableau_de_bord import bornes, pourcentage, tableau_de_bord_service
from quali_formation.tests import connecter

MAINTENANT = datetime(2026, 12, 15, 14, 0, tzinfo=PARIS)
MATIN = (FeuilleEmargement.Periode.MATIN, time(9, 0), time(12, 30))
APRES_MIDI = (FeuilleEmargement.Periode.APRES_MIDI, time(13, 30), time(17, 0))


class TableauDeBordBase(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.formation = self.creer_formation(self.compte, 'FOR-2026-001')
        self.numero = 0

    @staticmethod
    def creer_formation(compte, reference):
        return Formation.objects.create(reference=reference, intitule='Excel avancé', proprietaire=compte)

    def apprenants(self, nombre, organisme=None):
        liste = []
        for _ in range(nombre):
            self.numero += 1
            liste.append(Apprenant.objects.create(prenom='Paul', nom=f'Garnier {self.numero}', email=f'a{self.numero}@test.fr',
                                                  organisme=organisme or self.compte.organisme))
        return liste

    def session(self, debut, fin, places=10, inscrits=0, formation=None, **autres):
        session = Session.objects.create(formation=formation or self.formation, date_debut=debut, date_fin=fin,
                                         nombre_places=places, **autres)
        session.apprenants.set(self.apprenants(inscrits) if isinstance(inscrits, int) else inscrits)
        return session

    @staticmethod
    def feuille(session, jour, demi=MATIN):
        periode, debut, fin = demi
        return FeuilleEmargement.objects.create(session=session, date=jour, periode=periode, heure_debut=debut,
                                                heure_fin=fin, modalite=session.modalite)

    @staticmethod
    def signer(feuille, apprenant):
        return SignatureApprenant.objects.create(feuille=feuille, apprenant=apprenant, signature='data:image/png;base64,',
                                                 signee_le=timezone.now(), mode=SignatureApprenant.Mode.QR)

    def indicateurs(self, periode='mois', compte=None):
        return tableau_de_bord_service.indicateurs(compte or self.compte, periode, maintenant=MAINTENANT)


class CriteresTests(TableauDeBordBase):
    # CA1 : 10 places, 8 inscrits, terminée le 10/12 -> remplissage « Ce mois-ci » = 80 %
    def test_ca1_remplissage_80(self):
        self.session(date(2026, 12, 8), date(2026, 12, 10), places=10, inscrits=8)
        self.assertEqual(self.indicateurs()['remplissage']['valeur'], 80)

    # CA2 : du 28/11 au 03/12 -> comptée en décembre uniquement (date de fin, RG03)
    def test_ca2_session_rattachee_a_sa_date_de_fin(self):
        self.session(date(2026, 11, 28), date(2026, 12, 3), places=10, inscrits=5)
        self.assertEqual(self.indicateurs('mois')['remplissage']['valeur'], 50)
        self.assertIsNone(self.indicateurs('mois')['remplissage']['precedente'])  # pas dans novembre
        self.assertTrue(self.indicateurs('dernier')['remplissage']['aucune_donnee'])

    # CA3 : sans nombre de places -> ignorée (RG18)
    def test_ca3_session_sans_nombre_de_places_ignoree(self):
        self.session(date(2026, 12, 1), date(2026, 12, 2), places=None, inscrits=6)
        self.assertTrue(self.indicateurs()['remplissage']['aucune_donnee'])
        self.session(date(2026, 12, 3), date(2026, 12, 4), places=4, inscrits=3)
        self.assertEqual(self.indicateurs()['remplissage']['valeur'], 75)

    # CA4 : 4 inscrits, 2 demi-journées passées, 7 signatures -> présence = 88 % (7 ÷ 8)
    def test_ca4_presence_88(self):
        inscrits = self.apprenants(4)
        session = self.session(date(2026, 12, 14), date(2026, 12, 14), inscrits=inscrits)
        matin, apres_midi = self.feuille(session, date(2026, 12, 14)), self.feuille(session, date(2026, 12, 14), APRES_MIDI)
        for apprenant in inscrits:
            self.signer(matin, apprenant)
        for apprenant in inscrits[:3]:
            self.signer(apres_midi, apprenant)
        self.assertEqual(self.indicateurs()['presence']['valeur'], 88)

    # CA5 : demi-journée pas encore terminée -> non comptée (RG21 : date et heure de fin)
    def test_ca5_demi_journee_pas_terminee_non_comptee(self):
        inscrits = self.apprenants(2)
        session = self.session(date(2026, 12, 15), date(2026, 12, 16), inscrits=inscrits)
        matin = self.feuille(session, date(2026, 12, 15))  # finie à 12 h 30
        apres_midi = self.feuille(session, date(2026, 12, 15), APRES_MIDI)  # finit à 17 h 00
        self.feuille(session, date(2026, 12, 16))  # demain
        self.signer(matin, inscrits[0])
        self.signer(apres_midi, inscrits[0])
        self.signer(apres_midi, inscrits[1])
        self.assertEqual(self.indicateurs()['presence']['valeur'], 50)  # seulement le matin : 1 ÷ 2

    # CA6 : session annulée -> non comptée
    def test_ca6_session_annulee_non_comptee(self):
        inscrits = self.apprenants(2)
        annulee = self.session(date(2026, 12, 7), date(2026, 12, 8), places=2, inscrits=inscrits,
                               statut=Session.Statut.ANNULEE)
        self.signer(self.feuille(annulee, date(2026, 12, 7)), inscrits[0])
        resultat = self.indicateurs()
        self.assertTrue(resultat['remplissage']['aucune_donnee'])
        self.assertTrue(resultat['presence']['aucune_donnee'])

    # CA7 : aucune session sur la période -> « aucune donnée » (RG08)
    def test_ca7_aucune_session(self):
        resultat = self.indicateurs()
        for taux in ('remplissage', 'presence'):
            self.assertEqual(resultat[taux], {'valeur': None, 'precedente': None, 'provisoire': True, 'aucune_donnee': True})

    # CA8 : « Ce mois-ci » provisoire ; « Mois dernier » pas provisoire (RG09)
    def test_ca8_provisoire(self):
        self.assertTrue(self.indicateurs('mois')['remplissage']['provisoire'])
        self.assertFalse(self.indicateurs('dernier')['remplissage']['provisoire'])
        self.assertFalse(self.indicateurs('dernier')['presence']['provisoire'])
        self.assertTrue(self.indicateurs('trois')['provisoire'])
        self.assertTrue(self.indicateurs('annee')['provisoire'])

    # CA9 : période précédente vide -> « Nouveau » (précédente sans valeur, RG07) ; sinon la valeur de novembre (RG05)
    def test_ca9_periode_precedente_vide(self):
        self.session(date(2026, 12, 1), date(2026, 12, 4), places=10, inscrits=8)
        remplissage = self.indicateurs()['remplissage']
        self.assertEqual((remplissage['valeur'], remplissage['precedente'], remplissage['aucune_donnee']), (80, None, False))
        self.session(date(2026, 11, 2), date(2026, 11, 30), places=10, inscrits=6)
        self.assertEqual(self.indicateurs()['remplissage']['precedente'], 60)

    # CA10 : sessions d'un autre organisme -> jamais comptées (RG11)
    def test_ca10_autre_organisme_jamais_compte(self):
        autre = connecter(Client(), email='autre@centre.fr')
        formation = self.creer_formation(autre, 'FOR-2026-002')
        inscrits = self.apprenants(3, organisme=autre.organisme)
        session = self.session(date(2026, 12, 7), date(2026, 12, 8), places=3, inscrits=inscrits, formation=formation)
        self.signer(self.feuille(session, date(2026, 12, 7)), inscrits[0])
        self.assertTrue(self.indicateurs()['remplissage']['aucune_donnee'])
        self.assertTrue(self.indicateurs()['presence']['aucune_donnee'])
        self.assertEqual(self.indicateurs(compte=autre)['remplissage']['valeur'], 100)  # l'autre centre voit les siennes


class ReglesTests(TableauDeBordBase):
    # RG02, RG05 : périodes au 15/12 et période précédente complète
    def test_bornes_des_periodes(self):
        jour = date(2026, 12, 15)
        self.assertEqual(bornes('mois', jour), ((date(2026, 12, 1), date(2026, 12, 31)), (date(2026, 11, 1), date(2026, 11, 30))))
        self.assertEqual(bornes('dernier', jour), ((date(2026, 11, 1), date(2026, 11, 30)), (date(2026, 10, 1), date(2026, 10, 31))))
        self.assertEqual(bornes('trois', jour), ((date(2026, 10, 1), date(2026, 12, 31)), (date(2026, 7, 1), date(2026, 9, 30))))
        self.assertEqual(bornes('annee', jour), ((date(2026, 1, 1), date(2026, 12, 31)), (date(2025, 1, 1), date(2025, 12, 31))))

    def test_bornes_en_janvier_et_en_mars(self):
        self.assertEqual(bornes('dernier', date(2027, 1, 10)), ((date(2026, 12, 1), date(2026, 12, 31)), (date(2026, 11, 1), date(2026, 11, 30))))
        self.assertEqual(bornes('trois', date(2027, 1, 10)), ((date(2026, 11, 1), date(2027, 1, 31)), (date(2026, 8, 1), date(2026, 10, 31))))
        self.assertEqual(bornes('mois', date(2028, 3, 5))[1], (date(2028, 2, 1), date(2028, 2, 29)))  # février bissextile

    def test_arrondi_a_l_unite(self):
        self.assertEqual(pourcentage(7, 8), 88)  # 87,5
        self.assertEqual(pourcentage(13, 20), 65)
        self.assertEqual(pourcentage(1, 3), 33)
        self.assertEqual(pourcentage(2, 3), 67)
        self.assertEqual(pourcentage(173, 200), 87)  # 86,5 -> 87
        self.assertIsNone(pourcentage(0, 0))

    def test_remplissage_sur_l_ensemble_des_sessions_de_la_periode_terminees_ou_non(self):
        self.session(date(2026, 12, 1), date(2026, 12, 3), places=10, inscrits=8)  # terminée
        self.session(date(2026, 12, 20), date(2026, 12, 22), places=10, inscrits=5)  # à venir, fin en décembre
        self.assertEqual(self.indicateurs()['remplissage']['valeur'], 65)  # 13 ÷ 20

    def test_presence_signatures_du_formateur_absents_et_non_inscrits_ne_comptent_pas(self):
        inscrits = self.apprenants(2)
        session = self.session(date(2026, 12, 9), date(2026, 12, 9), inscrits=inscrits)
        feuille = self.feuille(session, date(2026, 12, 9))
        feuille.signature_formateur = 'data:image/png;base64,'  # RG23 : signature du formateur
        feuille.ouverte_le = feuille.cloturee_le = timezone.now()  # RG22 : clôturée, comptée
        feuille.save()
        self.signer(feuille, self.apprenants(1)[0])  # quelqu'un qui n'est pas inscrit
        self.assertEqual(self.indicateurs()['presence']['valeur'], 0)  # RG24 : personne n'a signé
        self.signer(feuille, inscrits[1])
        self.assertEqual(self.indicateurs()['presence']['valeur'], 50)

    def test_session_sans_demi_journee_passee_presence_sans_donnee_mais_remplissage_calcule(self):
        session = self.session(date(2026, 12, 28), date(2026, 12, 29), places=4, inscrits=2)
        self.feuille(session, date(2026, 12, 28))
        resultat = self.indicateurs()
        self.assertEqual(resultat['remplissage']['valeur'], 50)
        self.assertTrue(resultat['presence']['aucune_donnee'])

    def test_evolution_par_rapport_a_toute_la_periode_precedente(self):
        self.session(date(2026, 9, 1), date(2026, 9, 30), places=10, inscrits=4)  # juillet → septembre
        self.session(date(2026, 10, 1), date(2026, 10, 2), places=10, inscrits=9)  # octobre → décembre
        resultat = self.indicateurs('trois')
        self.assertEqual((resultat['du'], resultat['au']), ('2026-10-01', '2026-12-31'))
        self.assertEqual((resultat['remplissage']['valeur'], resultat['remplissage']['precedente']), (90, 40))


@mock.patch('quali_formation.tableau_de_bord.heure_actuelle', return_value=MAINTENANT)
class ApiTests(TableauDeBordBase):
    def test_get_indicateurs_ce_mois_ci_par_defaut(self, _heure):
        self.session(date(2026, 12, 8), date(2026, 12, 10), places=10, inscrits=8)
        reponse = self.client.get('/tableau-de-bord/indicateurs')
        self.assertEqual(reponse.status_code, 200)
        corps = reponse.json()
        self.assertEqual((corps['periode'], corps['du'], corps['au'], corps['provisoire']), ('mois', '2026-12-01', '2026-12-31', True))
        self.assertEqual(corps['remplissage'], {'valeur': 80, 'precedente': None, 'provisoire': True, 'aucune_donnee': False})
        self.assertEqual(corps['presence'], {'valeur': None, 'precedente': None, 'provisoire': True, 'aucune_donnee': True})

    def test_get_indicateurs_selon_la_periode(self, _heure):
        self.session(date(2026, 11, 2), date(2026, 11, 6), places=10, inscrits=7)
        corps = self.client.get('/tableau-de-bord/indicateurs?periode=dernier').json()
        self.assertEqual((corps['periode'], corps['du'], corps['au'], corps['provisoire']), ('dernier', '2026-11-01', '2026-11-30', False))
        self.assertEqual(corps['remplissage']['valeur'], 70)

    def test_periode_inconnue_400(self, _heure):
        reponse = self.client.get('/tableau-de-bord/indicateurs?periode=semaine')
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(reponse.json()['code'], 'PERIODE_INVALIDE')

    def test_non_connecte_401(self, _heure):
        reponse = Client().get('/tableau-de-bord/indicateurs')
        self.assertEqual(reponse.status_code, 401)
        self.assertEqual(reponse.json()['code'], 'NON_CONNECTE')

    def test_centre_non_renseigne_403(self, _heure):
        client = Client()
        connecter(client, email='nouveau@centre.fr', centre=False)
        self.assertEqual(client.get('/tableau-de-bord/indicateurs').status_code, 403)
