"""SCRUM-170 « Programmer un envoi depuis l'onglet Documents » : GET / POST /sessions/<id>/envois/."""

from datetime import date

from django.test import TestCase

from quali_formation.envois import message_sans_email
from quali_formation.models import (
    Apprenant,
    Entreprise,
    Envoi,
    Formateur,
    Formation,
    Formulaire,
    FormulaireOrigine,
    Session,
)
from quali_formation.tests import connecter


class EnvoisSessionTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        org = self.compte.organisme
        formation = Formation.objects.create(reference='F-1', intitule='Excel avancé', proprietaire=self.compte)
        self.leroy = Entreprise.objects.create(organisme=org, raison_sociale='Atelier Leroy', siret='12345678900011',
                                               email='contact@leroy.fr', interlocuteur_email='rh@leroy.fr')
        self.durand = Entreprise.objects.create(organisme=org, raison_sociale='Société Durand', siret='12345678900012')
        self.sophie = Apprenant.objects.create(organisme=org, prenom='Sophie', nom='Leroy', email='sophie@exemple.fr',
                                               entreprise_cliente=self.leroy)
        self.thomas = Apprenant.objects.create(organisme=org, prenom='Thomas', nom='Petit', email='')
        self.paul = Apprenant.objects.create(organisme=org, prenom='Paul', nom='Durand', email='paul@exemple.fr',
                                             entreprise_cliente=self.durand)
        self.hors_session = Apprenant.objects.create(organisme=org, prenom='Hugo', nom='Weber', email='h@exemple.fr')
        self.nadia = Formateur.objects.create(organisme=org, prenom='Nadia', nom='Haddad', email='nadia@exemple.fr')
        self.session = Session.objects.create(formation=formation, date_debut=date(2026, 12, 3),
                                              date_fin=date(2026, 12, 5), lieu='Lyon')
        self.session.apprenants.set([self.sophie, self.thomas, self.paul])
        self.session.formateurs.set([self.nadia])
        self.questionnaire = FormulaireOrigine.objects.filter(type='QUESTIONNAIRE').first()

    def url(self, session=None):
        return f'/sessions/{(session or self.session).pk}/envois/'

    def envoi(self, **changements):
        donnees = {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                         {'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}],
            'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk},
                              {'categorie': 'FORMATEUR', 'id': self.nadia.pk},
                              {'categorie': 'ENTREPRISE', 'id': self.leroy.pk}],
            'date': '2026-12-02', 'heure': '09:00', 'mode': 'AUTOMATIQUE',
        }
        donnees.update(changements)
        return self.client.post(self.url(), donnees, content_type='application/json')

    def test_ca6_programmer_enregistre_l_envoi_avec_tous_ses_elements(self):
        reponse = self.envoi()
        self.assertEqual(reponse.status_code, 201)
        corps = reponse.json()
        self.assertEqual((corps['date'], corps['heure'], corps['mode']), ('2026-12-02', '09:00', 'AUTOMATIQUE'))
        self.assertEqual([(e['type'], e['nom']) for e in corps['elements']],
                         [('DOCUMENT', 'Convocation'), ('QUESTIONNAIRE', self.questionnaire.nom)])
        # Entreprise : adresse de l'interlocuteur d'abord (décision BA)
        self.assertEqual([(d['categorie'], d['nom'], d['email']) for d in corps['destinataires']], [
            ('APPRENANT', 'Sophie Leroy', 'sophie@exemple.fr'), ('FORMATEUR', 'Nadia Haddad', 'nadia@exemple.fr'),
            ('ENTREPRISE', 'Atelier Leroy', 'rh@leroy.fr')])
        envoi = Envoi.objects.get()
        self.assertEqual((envoi.session, envoi.cree_par, envoi.elements.count(), envoi.destinataires.count()),
                         (self.session, self.compte, 2, 3))
        liste = self.client.get(self.url()).json()['envois']
        self.assertEqual([e['id'] for e in liste], [envoi.pk])

    def test_mode_me_le_rappeler_et_doublons_ignores(self):
        element = {'type': 'DOCUMENT', 'reference': 'PROGRAMME'}
        apprenant = {'categorie': 'APPRENANT', 'id': self.sophie.pk}
        reponse = self.envoi(mode='RAPPEL', elements=[element, element], destinataires=[apprenant, apprenant])
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual((len(reponse.json()['elements']), len(reponse.json()['destinataires'])), (1, 1))
        self.assertEqual(Envoi.objects.get().mode, 'RAPPEL')

    def test_entreprise_sans_interlocuteur_adresse_de_l_entreprise_sinon_sans_email(self):
        self.leroy.interlocuteur_email = ''
        self.leroy.save()
        reponse = self.envoi(destinataires=[{'categorie': 'ENTREPRISE', 'id': self.leroy.pk}])
        self.assertEqual(reponse.json()['destinataires'][0]['email'], 'contact@leroy.fr')
        reponse = self.envoi(destinataires=[{'categorie': 'ENTREPRISE', 'id': self.durand.pk}])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DESTINATAIRE_SANS_EMAIL'))

    def test_ca4_destinataire_sans_email_rien_n_est_enregistre(self):
        for mode in ('AUTOMATIQUE', 'RAPPEL'):
            reponse = self.envoi(mode=mode, destinataires=[{'categorie': 'APPRENANT', 'id': self.thomas.pk},
                                                           {'categorie': 'APPRENANT', 'id': self.sophie.pk}])
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DESTINATAIRE_SANS_EMAIL'))
            self.assertEqual(reponse.json()['detail'],
                             "1 destinataire n’a pas d’adresse e-mail : Thomas Petit. "
                             "Ajoutez son adresse ou décochez-le pour programmer l’envoi.")
        self.assertFalse(Envoi.objects.exists())

    def test_message_sans_email_au_pluriel(self):
        self.assertEqual(message_sans_email(['Thomas Petit', 'Société Durand']),
                         "2 destinataires n’ont pas d’adresse e-mail : Thomas Petit, Société Durand. "
                         "Ajoutez leur adresse ou décochez-les pour programmer l’envoi.")

    def test_ca6_etape_incomplete_rien_n_est_enregistre(self):
        for manque in ({'elements': []}, {'destinataires': []}, {'date': ''}, {'heure': ''}, {'mode': ''},
                       {'mode': 'PIGEON'}):
            self.assertEqual(self.envoi(**manque).status_code, 400, manque)
        self.assertFalse(Envoi.objects.exists())

    def test_element_ou_destinataire_inconnu_refuse(self):
        cas = [
            ({'elements': [{'type': 'DOCUMENT', 'reference': 'INCONNU'}]}, 'ELEMENT_INTROUVABLE'),
            ({'elements': [{'type': 'QUESTIONNAIRE', 'reference': 'origine-INCONNU'}]}, 'ELEMENT_INTROUVABLE'),
            ({'destinataires': [{'categorie': 'APPRENANT', 'id': self.hors_session.pk}]}, 'DESTINATAIRE_INTROUVABLE'),
            ({'destinataires': [{'categorie': 'FORMATEUR', 'id': self.sophie.pk}]}, 'DESTINATAIRE_INTROUVABLE'),
        ]
        for changement, code in cas:
            reponse = self.envoi(**changement)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, code), changement)
        self.assertFalse(Envoi.objects.exists())

    def test_questionnaire_du_centre_accepte_quiz_refuse(self):
        org = self.compte.organisme
        cree = Formulaire.objects.create(organisme=org, type='QUESTIONNAIRE', nom='Mon questionnaire',
                                         contenu={'sections': []})
        quiz = Formulaire.objects.create(organisme=org, type='QUIZ', nom='Mon quiz', contenu={'sections': []})
        reponse = self.envoi(elements=[{'type': 'QUESTIONNAIRE', 'reference': str(cree.pk)}])
        self.assertEqual((reponse.status_code, reponse.json()['elements'][0]['nom']), (201, 'Mon questionnaire'))
        reponse = self.envoi(elements=[{'type': 'QUESTIONNAIRE', 'reference': str(quiz.pk)}])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ELEMENT_INTROUVABLE'))

    def test_ca7_envoi_invisible_depuis_un_autre_centre(self):
        self.assertEqual(self.envoi().status_code, 201)
        connecter(self.client, 'autre@organisme.fr')
        for reponse in (self.client.get(self.url()), self.envoi()):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))
        self.assertEqual(Envoi.objects.count(), 1)

    def test_non_connecte_401(self):
        self.client.logout()
        self.assertEqual(self.client.get(self.url()).status_code, 401)

    def test_onglet_entreprises_donne_l_adresse_d_envoi(self):
        entreprises = self.client.get(f'/sessions/{self.session.pk}/entreprises/').json()['entreprises']
        self.assertEqual({e['raison_sociale']: e['email'] for e in entreprises},
                         {'Atelier Leroy': 'rh@leroy.fr', 'Société Durand': ''})
