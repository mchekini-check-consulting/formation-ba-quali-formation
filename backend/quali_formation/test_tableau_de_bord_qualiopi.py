"""SCRUM-283 « Tableau de bord : conformité Qualiopi calculée à partir des preuves du logiciel » : un test par critère
d'acceptation (CA1 à CA8), puis la correspondance indicateur -> preuve (RG31), les numéros principaux des questionnaires,
l'étiquette (RG34) et GET /tableau-de-bord/qualiopi (401, 403)."""

from datetime import date

from django.test import Client
from django.utils import timezone

from quali_formation.models import (
    Envoi,
    EnvoiElement,
    Formateur,
    FormateurDocument,
    Formation,
    Formulaire,
    FormulaireOrigine,
)
from quali_formation.qualiopi import INDICATEURS, PREUVES, etiquette
from quali_formation.tableau_de_bord_qualiopi import (
    conformite_qualiopi_service,
    indicateurs_principaux,
)
from quali_formation.test_tableau_de_bord_actions import ActionsBase
from quali_formation.tests import connecter


class QualiopiBase(ActionsBase):
    def conformite(self, compte=None):
        return conformite_qualiopi_service.conformite(compte or self.compte)

    def valides(self, compte=None):
        return [i['numero'] for i in self.conformite(compte)['indicateurs'] if i['valide']]

    def envoyer(self, type_element, reference, statut=Envoi.Statut.ENVOYE, session=None):
        envoi = self.envoi(session or self.reference, statut)
        EnvoiElement.objects.create(envoi=envoi, type=type_element, reference=reference, nom=reference)
        return envoi

    def formateur(self, avec_cv=False, compte=None):
        formateur = Formateur.objects.create(prenom='Nadia', nom='Benali', email='nadia@test.fr',
                                             organisme=(compte or self.compte).organisme)
        if avec_cv:
            FormateurDocument.objects.create(formateur=formateur, type=FormateurDocument.Type.CV, nom_fichier='cv.pdf',
                                             format='pdf', taille=4, contenu=b'%PDF')
        return formateur

    def statut_formation(self, statut, formation=None):
        formation = formation or self.formation
        Formation.objects.filter(pk=formation.pk).update(statut=statut)


class CriteresTests(QualiopiBase):
    # CA1 : organisme sans activité -> 0 validé, 0 %, « À renforcer »
    def test_ca1_sans_activite(self):
        resultat = self.conformite()
        self.assertEqual((resultat['valides'], resultat['a_completer'], resultat['total'], resultat['taux'], resultat['etiquette']),
                         (0, 32, 32, 0, 'À renforcer'))
        self.assertEqual(resultat['formations_incompletes'], 0)
        self.assertEqual(len(resultat['indicateurs']), 32)
        self.assertEqual(resultat['indicateurs'][0], {'numero': 1, 'critere': 1,
                                                      'libelle': 'Information détaillée et accessible sur les prestations',
                                                      'valide': False, 'preuve': ''})

    # CA2 : une formation VALIDEE -> 1, 5, 6 validés
    def test_ca2_formation_validee(self):
        self.statut_formation(Formation.Statut.VALIDEE)
        self.assertEqual(self.valides(), [1, 5, 6])
        self.assertEqual(self.conformite()['indicateurs'][0]['preuve'], 'Formation validée')

    # CA3 : feuille d'émargement clôturée -> 12 validé (lancée mais pas clôturée : non)
    def test_ca3_feuille_cloturee(self):
        feuille = self.ouvrir(self.feuille(self.reference, date(2026, 12, 7)))
        self.assertEqual(self.valides(), [])
        self.ouvrir(feuille, cloturee=True)
        self.assertEqual(self.valides(), [12])

    # CA4 : satisfaction à chaud ENVOYE -> 30 validé ; seulement PROGRAMME -> non
    def test_ca4_satisfaction_a_chaud(self):
        envoi = self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, 'origine-SATISFACTION_CHAUD', Envoi.Statut.PROGRAMME)
        self.assertEqual(self.valides(), [])
        Envoi.objects.filter(pk=envoi.pk).update(statut=Envoi.Statut.ENVOYE)
        # « 30 et 2 (taux de satisfaction publié) » : 30 et 2 sont des numéros principaux ; 2 n'a pas de preuve (RG31)
        self.assertEqual(self.valides(), [30])

    # CA5 : un formateur sans CV -> 21 non validé ; tous avec CV -> validé ; aucun formateur -> non validé
    def test_ca5_cv_des_formateurs(self):
        self.assertNotIn(21, self.valides())
        self.formateur(avec_cv=True)
        self.assertIn(21, self.valides())
        self.formateur(avec_cv=False)
        self.assertNotIn(21, self.valides())

    # CA6 : X + Y = 32
    def test_ca6_valides_plus_a_completer_egale_32(self):
        self.statut_formation(Formation.Statut.VALIDEE)
        self.envoyer(EnvoiElement.Type.DOCUMENT, 'CONVOCATION')
        self.compte.organisme.referent_handicap = 'Marie Arnaud'
        self.compte.organisme.save()
        resultat = self.conformite()
        self.assertEqual(resultat['valides'], 5)
        self.assertEqual(resultat['valides'] + resultat['a_completer'], 32)
        self.assertEqual(resultat['taux'], 16)  # 5 ÷ 32 = 15,6 %

    # CA7 : 3 formations INCOMPLETE -> 3 formations incomplètes (le bouton est testé côté écran)
    def test_ca7_formations_incompletes(self):
        for numero in range(2, 5):
            formation = self.creer_formation(self.compte, f'FOR-2026-10{numero}')
            self.statut_formation(Formation.Statut.INCOMPLETE, formation)
        self.statut_formation(Formation.Statut.BROUILLON)
        self.assertEqual(self.conformite()['formations_incompletes'], 3)

    # CA8 : données d'un autre organisme -> jamais comptées
    def test_ca8_autre_organisme(self):
        autre = connecter(Client(), email='autre@centre.fr')
        formation = self.creer_formation(autre, 'FOR-2026-002')
        self.statut_formation(Formation.Statut.VALIDEE, formation)
        session = self.session(date(2026, 12, 1), date(2026, 12, 2), formation=formation)
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, 'origine-RECLAMATION', session=session)
        self.ouvrir(self.feuille(session, date(2026, 12, 1)), cloturee=True)
        self.formateur(avec_cv=True, compte=autre)
        autre.organisme.referent_handicap = 'Paul Martin'
        autre.organisme.save()
        self.assertEqual(self.valides(), [])
        self.assertEqual(self.valides(compte=autre), [1, 5, 6, 12, 21, 26, 31, 32])


class PreuvesTests(QualiopiBase):
    def test_questionnaires_numeros_principaux_seulement(self):
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, 'origine-ANALYSE_POSITIONNEMENT')  # « 4, 8 (et 26 …) »
        self.assertEqual(self.valides(), [4, 8])  # pas 26
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, 'origine-AVIS_FORMATEUR')  # « 30 (et 10, 12) »
        self.assertEqual(self.valides(), [4, 8, 30])  # ni 10 ni 12

    def test_indicateurs_principaux(self):
        self.assertEqual(indicateurs_principaux('4, 8 (et 26 pour l’accessibilité)'), {4, 8})
        self.assertEqual(indicateurs_principaux('30 et 2 (taux de satisfaction publié)'), {30, 2})
        self.assertEqual(indicateurs_principaux('3 (taux d’abandon), 12, 32'), {3, 12, 32})
        self.assertEqual(indicateurs_principaux('10 (suivi) et 19 (preuve du suivi à distance)'), {10, 19})
        self.assertEqual(indicateurs_principaux(''), set())

    def test_questionnaire_personnalise_ou_copie_garde_ses_indicateurs(self):
        origine = FormulaireOrigine.objects.get(code='ANALYSE_BESOIN_CLIENT')  # « 4 (et 1, 5) »
        version = Formulaire.objects.create(organisme=self.compte.organisme, type=origine.type, origine=origine, nom='Point',
                                            statut=Formulaire.Statut.PERSONNALISE, contenu={})
        copie = Formulaire.objects.create(organisme=self.compte.organisme, type=origine.type, formation=self.formation,
                                          source=version, nom='Point (copie)', statut=Formulaire.Statut.PERSONNALISE, contenu={})
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, str(copie.pk))
        self.assertEqual(self.valides(), [4])  # ni 1 ni 5 (entre parenthèses)

    def test_questionnaire_cree_sans_origine_ne_valide_rien(self):
        cree = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', nom='Mon questionnaire',
                                         statut=Formulaire.Statut.CREE, contenu={})
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, str(cree.pk))
        self.assertEqual(self.valides(), [])

    def test_9_convocation_envoyee(self):
        self.envoyer(EnvoiElement.Type.DOCUMENT, 'CONVOCATION', Envoi.Statut.NON_ENVOYE)
        self.assertEqual(self.valides(), [])
        self.envoyer(EnvoiElement.Type.DOCUMENT, 'CONVOCATION')
        self.assertEqual(self.valides(), [9])

    def test_11_quiz_ou_attestation_envoye(self):
        self.envoyer(EnvoiElement.Type.DOCUMENT, 'ATTESTATION')
        self.assertEqual(self.valides(), [11])

    def test_11_quiz_envoye(self):
        quiz = Formulaire.objects.create(organisme=self.compte.organisme, type='QUIZ', nom='Quiz Excel',
                                         statut=Formulaire.Statut.CREE, contenu={})
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, str(quiz.pk))
        self.assertEqual(self.valides(), [11])

    def test_26_referent_handicap(self):
        self.compte.organisme.referent_handicap = '   '
        self.compte.organisme.save()
        self.assertEqual(self.valides(), [])
        self.compte.organisme.referent_handicap = 'Marie Arnaud'
        self.compte.organisme.save()
        self.assertEqual(self.valides(), [26])

    def test_31_32_reclamation_envoyee(self):
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, 'origine-RECLAMATION')
        resultat = self.conformite()
        self.assertEqual([i['numero'] for i in resultat['indicateurs'] if i['valide']], [31, 32])
        self.assertEqual(resultat['indicateurs'][30]['preuve'], 'Formulaire de réclamation envoyé')

    def test_reference_inconnue_ou_invalide_ignoree(self):
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, 'origine-INCONNU')
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, '999999')
        self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, '1' * 25)
        self.assertEqual(self.valides(), [])

    def test_referentiel_32_indicateurs_et_preuves(self):
        self.assertEqual([n for n, _, _ in INDICATEURS], list(range(1, 33)))
        self.assertEqual(sorted({c for _, c, _ in INDICATEURS}), list(range(1, 8)))
        self.assertEqual(sorted(PREUVES), [1, 4, 5, 6, 8, 9, 10, 11, 12, 21, 26, 30, 31, 32])

    def test_rg34_etiquette(self):
        self.assertEqual([etiquette(t) for t in (100, 99, 70, 69, 0)],
                         ['Prêt pour l’audit', 'En bonne voie', 'En bonne voie', 'À renforcer', 'À renforcer'])

    def test_toutes_les_preuves_disponibles_donnent_13_sur_32(self):
        # L'indicateur 10 n'est numéro principal que dans « Point d'étape », questionnaire optionnel pas chargé dans la
        # Bibliothèque : il ne peut pas encore être validé
        self.statut_formation(Formation.Statut.VALIDEE)
        for code in ('ANALYSE_POSITIONNEMENT', 'AVIS_FORMATEUR', 'SATISFACTION_CHAUD', 'RECLAMATION'):
            self.envoyer(EnvoiElement.Type.QUESTIONNAIRE, f'origine-{code}')
        self.envoyer(EnvoiElement.Type.DOCUMENT, 'CONVOCATION')
        self.envoyer(EnvoiElement.Type.DOCUMENT, 'ATTESTATION')
        feuille = self.feuille(self.reference, date(2026, 12, 7))
        feuille.ouverte_le = feuille.cloturee_le = timezone.now()
        feuille.save()
        self.formateur(avec_cv=True)
        self.compte.organisme.referent_handicap = 'Marie Arnaud'
        self.compte.organisme.save()
        resultat = self.conformite()
        self.assertEqual((resultat['valides'], resultat['a_completer'], resultat['taux'], resultat['etiquette']), (13, 19, 41, 'À renforcer'))
        self.assertEqual([i['numero'] for i in resultat['indicateurs'] if i['valide']],
                         [1, 4, 5, 6, 8, 9, 11, 12, 21, 26, 30, 31, 32])


class ApiTests(QualiopiBase):
    def test_get_qualiopi(self):
        self.statut_formation(Formation.Statut.VALIDEE)
        reponse = self.client.get('/tableau-de-bord/qualiopi')
        self.assertEqual(reponse.status_code, 200)
        corps = reponse.json()
        self.assertEqual(set(corps), {'valides', 'a_completer', 'total', 'taux', 'etiquette', 'formations_incompletes', 'indicateurs'})
        self.assertEqual((corps['valides'], corps['taux']), (3, 9))

    def test_non_connecte_401(self):
        reponse = Client().get('/tableau-de-bord/qualiopi')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (401, 'NON_CONNECTE'))

    def test_centre_non_renseigne_403(self):
        client = Client()
        connecter(client, email='nouveau@centre.fr', centre=False)
        self.assertEqual(client.get('/tableau-de-bord/qualiopi').status_code, 403)
