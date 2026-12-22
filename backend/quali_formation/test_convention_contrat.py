"""Convention (entreprises) et contrat de formation (particuliers) : participants de l'entreprise concernée seulement,
accord « 1 participant » / « 1 stagiaire », blocages et avertissement selon les destinataires (panneau « Ajouter un
envoi » en création et en modification, génération manuelle)."""

from datetime import date, time
from types import SimpleNamespace

from django.core import mail
from django.test import SimpleTestCase, override_settings

from quali_formation import envois_automatiques as auto
from quali_formation.documents_session import (
    Contexte,
    message_contrat_entreprises,
    message_contrat_salaries,
    message_convention_particuliers,
    message_documents_formateurs,
    remplir,
)
from quali_formation.models import (
    DocumentGenere,
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
)
from quali_formation.test_documents_session import texte_pdf
from quali_formation.test_envois import EnvoisBase
from quali_formation.test_envois_automatiques import A_L_HEURE, BOITE

CONVENTION = {'type': 'DOCUMENT', 'reference': 'CONVENTION'}
CONTRAT = {'type': 'DOCUMENT', 'reference': 'CONTRAT'}


class MessagesTests(SimpleTestCase):
    """Les messages nomment toutes les personnes ou entreprises concernées."""

    def test_convention_particuliers(self):
        self.assertEqual(message_convention_particuliers(['Claire Durand', 'Paul Martin']),
                         'La convention ne concerne que les entreprises. Pour Claire Durand et Paul Martin, choisissez '
                         'le contrat de formation.')

    def test_contrat_une_ou_plusieurs_entreprises(self):
        self.assertEqual(message_contrat_entreprises(['DURAND']),
                         'Le contrat de formation ne concerne que les particuliers. Pour l’entreprise DURAND, choisissez '
                         'la convention.')
        self.assertEqual(message_contrat_entreprises(['DURAND', 'MARTIN', 'PETIT']),
                         'Le contrat de formation ne concerne que les particuliers. Pour les entreprises DURAND, MARTIN '
                         'et PETIT, choisissez la convention.')

    def test_formateurs_un_ou_plusieurs_documents(self):
        self.assertEqual(message_documents_formateurs(['Bernard Adam']),
                         'La convention et le contrat de formation ne concernent pas les formateurs. Retirez Bernard '
                         'Adam des destinataires ou retirez ce document.')
        self.assertTrue(message_documents_formateurs(['A B', 'C D'], True).endswith(
            'Retirez A B et C D des destinataires ou retirez ces documents.'))

    def test_contrat_salaries_singulier_pluriel_et_verbe(self):
        self.assertEqual(message_contrat_salaries([('Lucie Bernard', 'DURAND')]),
                         'Lucie Bernard est salarié(e) de DURAND : la convention est généralement le bon document. '
                         'Programmer quand même ?')
        self.assertEqual(message_contrat_salaries([('Lucie Bernard', 'DURAND'), ('Marc Petit', 'DURAND')], 'Générer'),
                         'Lucie Bernard et Marc Petit sont salarié(e)s de DURAND : la convention est généralement le '
                         'bon document. Générer quand même ?')
        self.assertIn('sont salarié(e)s de DURAND et MARTIN :',
                      message_contrat_salaries([('A B', 'DURAND'), ('C D', 'MARTIN'), ('E F', 'DURAND')]))


class AccordEffectifTests(SimpleTestCase):
    """« 1 participant », « 2 participants » ; « 1 stagiaire » dans le contrat (même règle de remplissage)."""

    def remplir(self, contenu, nombre):
        session = SimpleNamespace(
            formation=SimpleNamespace(valeurs={}, sequences=SimpleNamespace(all=list), objectifs=SimpleNamespace(all=list),
                                      intitule='', duree_heures=None,
                                      get_modalite_display=lambda: '', date_mise_a_jour=None),
            modalite='PRESENTIEL', date_debut=None, date_fin=None, heure_debut=None, heure_fin=None, lieu='',
            lien_classe_virtuelle='', formateurs=SimpleNamespace(all=list), jours=None)
        apprenants = [SimpleNamespace(prenom=f'P{i}', nom='N', poste='') for i in range(nombre)]
        return remplir(contenu, Contexte(session=session, apprenants=apprenants))

    def test_singulier_et_pluriel(self):
        convention = '<p>L\'organisme accueillera {{session_nb_participants}} participants : {{liste_apprenants}}.</p>'
        self.assertIn('accueillera 1 participant : P0 N.', self.remplir(convention, 1))
        self.assertIn('accueillera 2 participants : P0 N, P1 N.', self.remplir(convention, 2))
        contrat = '<p>Effectif : {{ session_nb_participants }}&nbsp;stagiaires au maximum</p>'
        self.assertIn('Effectif : 1&nbsp;stagiaire au maximum', self.remplir(contrat, 1))
        self.assertIn('Effectif : 3&nbsp;stagiaires au maximum', self.remplir(contrat, 3))

    def test_autres_textes_inchanges(self):
        texte = '<p>{{session_nb_participants}} participantsX, 1 participants ailleurs</p>'
        self.assertEqual(self.remplir(texte, 1), '<p>1 participantsX, 1 participants ailleurs</p>')


class EnvoiConventionContratTests(EnvoisBase):
    """Panneau « Ajouter un envoi » : blocages contrôlés côté serveur, en création comme en modification. Sophie est
    salariée d'Atelier Leroy, Paul de Société Durand, Thomas est un particulier, Nadia est formatrice."""

    def setUp(self):
        super().setUp()
        self.thomas.email = 'thomas@exemple.fr'
        self.thomas.save()
        self.durand.email = 'contact@durand.fr'
        self.durand.save()

    def a(self, *personnes, categorie='APPRENANT'):
        return [{'categorie': categorie, 'id': p.pk} for p in personnes]

    def refus(self, reponse, code, message):
        self.assertEqual(reponse.status_code, 400, reponse.content)
        self.assertEqual((reponse.json()['code'], reponse.json()['detail']), (code, message))

    def test_convention_pour_un_particulier_bloquee(self):
        reponse = self.envoi(elements=[CONVENTION], destinataires=self.a(self.sophie, self.thomas))
        self.refus(reponse, 'CONVENTION_PARTICULIER', message_convention_particuliers(['Thomas Petit']))
        self.assertFalse(Envoi.objects.exists())

    def test_contrat_pour_des_entreprises_bloque_et_toutes_nommees(self):
        reponse = self.envoi(elements=[CONTRAT], destinataires=self.a(self.leroy, self.durand, categorie='ENTREPRISE'))
        self.refus(reponse, 'CONTRAT_ENTREPRISE', message_contrat_entreprises(['Atelier Leroy', 'Société Durand']))

    def test_convention_ou_contrat_pour_un_formateur_bloque(self):
        nadia = self.a(self.nadia, categorie='FORMATEUR')
        self.refus(self.envoi(elements=[CONTRAT], destinataires=nadia), 'DOCUMENT_FORMATEUR',
                   message_documents_formateurs(['Nadia Haddad']))
        self.refus(self.envoi(elements=[CONVENTION, CONTRAT], destinataires=nadia), 'DOCUMENT_FORMATEUR',
                   message_documents_formateurs(['Nadia Haddad'], True))

    def test_contrat_pour_un_salarie_pas_bloque_cote_serveur(self):
        self.assertEqual(self.envoi(elements=[CONTRAT], destinataires=self.a(self.sophie, self.thomas)).status_code, 201)

    def test_autorises(self):
        """Convention pour une entreprise ou pour un apprenant salarié ; autres documents pour tout le monde."""
        self.assertEqual(self.envoi(elements=[CONVENTION], destinataires=self.a(self.leroy, categorie='ENTREPRISE')
                                    + self.a(self.paul)).status_code, 201)
        self.assertEqual(self.envoi().status_code, 201)  # convocation : entreprise, apprenant, formateur

    def test_modification_bloquee_envoi_inchange(self):
        envoi_id = self.envoi().json()['id']
        reponse = self.client.put(f'{self.url()}{envoi_id}/', {
            'elements': [CONVENTION], 'destinataires': self.a(self.thomas),
            'date': '2026-12-04', 'heure': '09:00', 'mode': 'AUTOMATIQUE'}, content_type='application/json')
        self.refus(reponse, 'CONVENTION_PARTICULIER', message_convention_particuliers(['Thomas Petit']))
        self.assertEqual(list(Envoi.objects.get(pk=envoi_id).elements.values_list('reference', flat=True)),
                         ['CONVOCATION', f'origine-{self.questionnaire.code}'])


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True, ADRESSE_FRONTEND='https://ecran.test')
class ConventionEnvoyeeTests(EnvoisBase):
    """Article 2 de la convention envoyée : seuls les participants de l'entreprise concernée."""

    def setUp(self):
        super().setUp()
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()
        self.thomas.email = 'thomas@exemple.fr'
        self.thomas.save()

    def envoyer(self, destinataire):
        envoi = Envoi.objects.create(session=self.session, date_envoi=date(2026, 12, 2), heure_envoi=time(9),
                                     mode=Envoi.Mode.AUTOMATIQUE, cree_par=self.compte)
        EnvoiElement.objects.create(envoi=envoi, type='DOCUMENT', reference='CONVENTION', nom='Convention', ordre=0)
        EnvoiDestinataire.objects.create(envoi=envoi, email='x@exemple.fr', **destinataire)
        auto.envoyer_les_envois_dus(A_L_HEURE)
        return texte_pdf(mail.outbox[-1].attachments[0][1])

    def test_salarie_seuls_les_participants_de_son_entreprise_au_singulier(self):
        texte = self.envoyer({'categorie': 'APPRENANT', 'apprenant': self.sophie, 'nom': 'Sophie Leroy'})
        self.assertIn('1 participant : Sophie Leroy.', texte)
        self.assertNotIn('Thomas', texte)
        self.assertNotIn('Paul', texte)

    def test_convention_pour_un_particulier_programmee_avant_le_blocage_ne_liste_personne(self):
        texte = self.envoyer({'categorie': 'APPRENANT', 'apprenant': self.thomas, 'nom': 'Thomas Petit'})
        self.assertNotIn('Sophie', texte)
        self.assertNotIn('Paul', texte)
        self.assertIn('0 participants', texte)


class GenerationConventionContratTests(EnvoisBase):
    """Génération manuelle : convention bloquée seulement s'il n'y a aucune entreprise (particuliers nommés) ; contrat
    pour tous les apprenants, salariés compris (l'avertissement est à l'écran)."""

    def generer(self, type_modele):
        return self.client.post(f'/sessions/{self.session.pk}/documents/{type_modele}/generer')

    def test_convention_que_des_particuliers_bloquee_et_nommes(self):
        claire = type(self.thomas).objects.create(organisme=self.compte.organisme, prenom='Claire', nom='Durand',
                                                  email='c@exemple.fr')
        self.session.apprenants.set([self.thomas, claire])
        reponse = self.generer('CONVENTION')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'SANS_ENTREPRISE_CLIENTE'))
        self.assertEqual(reponse.json()['detail'], message_convention_particuliers(['Claire Durand', 'Thomas Petit']))

    def test_convention_session_mixte_une_par_entreprise_sans_les_particuliers(self):
        self.assertEqual(self.generer('CONVENTION').json()['nombre'], 2)
        for document in DocumentGenere.objects.filter(type='CONVENTION'):
            self.assertNotIn('Thomas', document.contenu)
            self.assertIn('1 participant :', document.contenu)

    def test_contrat_pour_tous_les_apprenants(self):
        self.assertEqual(self.generer('CONTRAT').json()['nombre'], 3)
        self.assertIn('3 stagiaires', DocumentGenere.objects.filter(type='CONTRAT').first().contenu)
