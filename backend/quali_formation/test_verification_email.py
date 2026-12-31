"""Complément SCRUM-208 : vérification du domaine des adresses e-mail des fiches (création, « Corriger l'adresse »),
suggestion de faute de frappe, POST /emails/verification, données et adresses de recette (dev et qualif).

Jamais Internet : l'annuaire (DNS) est simulé par FauxAnnuaire."""

from types import SimpleNamespace
from typing import ClassVar
from unittest import mock

import dns.exception
import dns.name
import dns.resolver
from django.core import mail
from django.test import Client, TestCase, override_settings

from quali_formation import envois_automatiques as auto
from quali_formation import verification_email as verif
from quali_formation.models import Envoi, EnvoiDestinataire
from quali_formation.test_echecs_envoi import EchecsBase
from quali_formation.test_envois import EnvoisBase
from quali_formation.tests import connecter

MX = 'MX'
NUL = 'NUL'  # « ne reçoit aucun e-mail » (MX nul)
A = 'A'  # pas de MX mais une adresse du domaine
SANS = 'SANS'  # existe mais ni MX ni adresse
MUET = 'MUET'  # pas de réponse du réseau
PANNE = 'PANNE'  # aucun serveur DNS joignable
ANNUAIRE = {'gmail.com': MX, 'orange.fr': MX, 'gmial.com': MX, 'leroy.fr': MX, 'exemple.fr': SANS, 'example.com': NUL,
            'site-perso.fr': A, 'lent.fr': MUET, 'coupe.fr': PANNE}


class FauxAnnuaire:
    """Résolveur DNS simulé d'après ANNUAIRE ; domaine absent : NXDOMAIN (n'existe pas)."""

    lifetime = None
    questions: ClassVar[list] = []

    def resolve(self, domaine, type_enregistrement):
        FauxAnnuaire.questions.append((domaine, type_enregistrement))
        cas = ANNUAIRE.get(domaine)
        if cas is None:
            raise dns.resolver.NXDOMAIN
        if cas == MUET:
            raise dns.exception.Timeout
        if cas == PANNE:
            raise dns.resolver.NoNameservers
        if type_enregistrement == 'MX' and cas in (MX, NUL):
            serveur = dns.name.root if cas == NUL else dns.name.from_text(f'mx.{domaine}')
            return [SimpleNamespace(exchange=serveur)]
        if type_enregistrement == 'A' and cas == A:
            return [SimpleNamespace(address='192.0.2.1')]
        raise dns.resolver.NoAnswer


def annuaire():
    FauxAnnuaire.questions = []
    return mock.patch('quali_formation.verification_email.dns.resolver.Resolver', FauxAnnuaire)


@override_settings(VERIFICATION_DOMAINE_EMAIL=True, RECETTE_EMAILS=False)
class DomaineTests(TestCase):

    def setUp(self):
        patch = annuaire()
        patch.start()
        self.addCleanup(patch.stop)

    def test_etat_du_domaine(self):
        self.assertEqual({d: verif.etat_domaine(d) for d in (
            'gmail.com', 'site-perso.fr', 'exemple.fr', 'example.com', 'gmial.co', 'lent.fr', 'coupe.fr')}, {
            'gmail.com': verif.OK, 'site-perso.fr': verif.OK, 'exemple.fr': verif.INEXISTANT,
            'example.com': verif.INEXISTANT, 'gmial.co': verif.INEXISTANT, 'lent.fr': verif.INCONNU,
            'coupe.fr': verif.INCONNU})

    def test_probleme_domaine(self):
        self.assertEqual(verif.probleme_domaine('claire@gmial.co'),
                         'Le domaine « gmial.co » n’existe pas. Vérifiez l’adresse.')
        self.assertEqual(verif.probleme_domaine('claire@Example.com'),
                         'Le domaine « example.com » n’existe pas. Vérifiez l’adresse.')  # ne reçoit pas d'e-mails
        self.assertIsNone(verif.probleme_domaine('claire@gmail.com'))
        self.assertIsNone(verif.probleme_domaine('claire@lent.fr'))  # réseau muet : on n'empêche pas
        self.assertIsNone(verif.probleme_domaine('claire@'))

    @override_settings(VERIFICATION_DOMAINE_EMAIL=False)
    def test_verification_desactivee(self):
        self.assertIsNone(verif.probleme_domaine('claire@gmial.co'))
        self.assertEqual(FauxAnnuaire.questions, [])

    def test_suggestion(self):
        self.assertEqual(verif.suggestion('claire@gmial.com'), 'claire@gmail.com')
        self.assertEqual(verif.suggestion('Claire.Martin@Hotmial.fr'), 'Claire.Martin@hotmail.fr')
        self.assertEqual(verif.suggestion('claire@orange.fe'), 'claire@orange.fr')
        self.assertIsNone(verif.suggestion('claire@gmail.com'))  # domaine courant exact
        self.assertIsNone(verif.suggestion('claire@leroy.fr'))  # loin de tout domaine courant
        self.assertIsNone(verif.suggestion('@gmial.com'))

    def test_route_de_verification(self):
        client = Client()
        connecter(client)
        verifier = lambda email: client.post('/emails/verification', {'email': email},
                                             content_type='application/json').json()
        self.assertEqual(verifier('claire@gmial.co'), {
            'erreur': 'Le domaine « gmial.co » n’existe pas. Vérifiez l’adresse.', 'suggestion': 'claire@gmail.com'})
        self.assertEqual(verifier(' claire@gmial.com '), {'erreur': None, 'suggestion': 'claire@gmail.com'})
        self.assertEqual(verifier('claire'), {'erreur': None, 'suggestion': None})
        self.assertEqual(verifier(42), {'erreur': None, 'suggestion': None})
        self.assertEqual(Client().post('/emails/verification', {'email': 'a@b.fr'},
                                       content_type='application/json').status_code, 401)


@override_settings(VERIFICATION_DOMAINE_EMAIL=True, RECETTE_EMAILS=False)
class CreationFichesTests(TestCase):
    """Création d'un apprenant, d'un formateur, d'une entreprise (et de son interlocuteur) : domaine bloquant."""

    BLOQUE = 'Le domaine « gmial.co » n’existe pas. Vérifiez l’adresse.'

    def setUp(self):
        self.compte = connecter(self.client)
        patch = annuaire()
        patch.start()
        self.addCleanup(patch.stop)

    def poster(self, url, **corps):
        return self.client.post(url, corps, content_type='application/json')

    def apprenant(self, email):
        return self.poster('/apprenants/', prenom='Claire', nom='Martin', email=email, statut='PARTICULIER')

    def formateur(self, email):
        return self.poster('/formateurs/', prenom='Marc', nom='Garnier', email=email, specialites='Formateur bureautique')

    def entreprise(self, **emails):
        return self.poster('/entreprises/', raison_sociale='SOCIETE DURAND', siret='389 456 123 00034',
                           adresse='12 RUE DE LA PAIX', code_postal='75002', ville='PARIS', **emails)

    def test_apprenant(self):
        self.assertEqual((self.apprenant('claire@gmial.co').status_code, self.apprenant('claire@gmial.co').json()),
                         (400, {'email': [self.BLOQUE]}))
        self.assertEqual(self.apprenant('claire@gmail.com').status_code, 201)
        self.assertEqual(self.apprenant('claire2@lent.fr').status_code, 201)  # vérification impossible

    def test_formateur(self):
        self.assertEqual(self.formateur('marc@gmial.co').json(), {'email': [self.BLOQUE]})
        self.assertEqual(self.formateur('marc@orange.fr').status_code, 201)

    def test_entreprise_et_interlocuteur(self):
        self.assertEqual(self.entreprise(email='contact@gmial.co').json(), {'email': [self.BLOQUE]})
        self.assertEqual(self.entreprise(interlocuteur_email='rh@gmial.co').json(),
                         {'interlocuteur_email': [self.BLOQUE]})
        self.assertEqual(self.entreprise().status_code, 201)  # adresses facultatives, rien à vérifier

    def test_format_invalide_inchange(self):
        self.assertEqual(self.apprenant('claire').json(), {'email': ["Format d'e-mail invalide"]})
        self.assertEqual(FauxAnnuaire.questions, [])

    def test_hors_recette_les_domaines_de_test_sont_verifies(self):
        self.assertEqual(self.apprenant('claire@test113.fr').json(),
                         {'email': ['Le domaine « test113.fr » n’existe pas. Vérifiez l’adresse.']})
        self.assertEqual(self.apprenant('claire@introuvable.test').status_code, 400)

    @override_settings(RECETTE_EMAILS=True)
    def test_recette_domaines_de_test_acceptes_sans_verification(self):
        for email in ('a@exemple.fr', 'b@exemple.com', 'c@example.com', 'd@organisme.fr', 'e@centre.fr',
                      'f@test113.fr', 'g@test7.fr', 'introuvable@echec.test', 'boite-pleine@echec.test',
                      'sans-adresse@echec.test'):
            with self.subTest(email=email):
                self.assertEqual(self.apprenant(email).status_code, 201)
        self.assertEqual(FauxAnnuaire.questions, [])
        self.assertEqual(self.apprenant('claire@gmial.co').status_code, 400)  # les autres restent vérifiés


@override_settings(VERIFICATION_DOMAINE_EMAIL=True, RECETTE_EMAILS=False)
class CorrigerAdresseVerifieeTests(EnvoisBase):
    """« Corriger l'adresse » (SCRUM-208) : même vérification qu'à la création."""

    def setUp(self):
        super().setUp()
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()
        patch = annuaire()
        patch.start()
        self.addCleanup(patch.stop)

    def test_corriger_domaine_inexistant(self):
        reponse = self.envoi(elements=[{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
                             destinataires=[{'categorie': 'APPRENANT', 'id': self.paul.pk}])
        envoi = Envoi.objects.get(pk=reponse.json()['id'])
        destinataire = EnvoiDestinataire.objects.get(envoi=envoi)
        EnvoiDestinataire.objects.filter(pk=destinataire.pk).update(statut='ECHEC')
        url = f'{self.url()}{envoi.pk}/destinataires/{destinataire.pk}/email'
        reponse = self.client.put(url, {'email': 'paul@gmial.co'}, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code'], reponse.json()['detail']),
                         (400, 'DOMAINE_INEXISTANT', 'Le domaine « gmial.co » n’existe pas. Vérifiez l’adresse.'))
        self.paul.refresh_from_db()
        self.assertEqual(self.paul.email, 'paul@exemple.fr')  # rien n'est enregistré
        self.assertEqual(self.client.put(url, {'email': 'paul@gmail.com'}, content_type='application/json')
                         .status_code, 200)


class RecetteEnvoiTests(EchecsBase):
    """Adresses réservées de recette (dev et qualif) : échec simulé, aucun e-mail ne part vers elles."""

    def reserver(self, sophie, paul):
        self.sophie.email, self.paul.email = sophie, paul
        self.sophie.save()
        self.paul.save()

    @override_settings(RECETTE_EMAILS=True)
    def test_adresses_reservees(self):
        envoi = self.programmer()
        self.reserver('introuvable@echec.test', 'boite-pleine@echec.test')
        self.nadia.email = 'sans-adresse@echec.test'
        self.nadia.save()
        self.assertEqual(self.partir(), [])
        lignes = self.fenetre(envoi)
        self.assertEqual({n: (d['etat'], d['motif']) for n, d in lignes.items()}, {
            'Sophie Leroy': ('ECHEC', 'Adresse introuvable'), 'Paul Durand': ('ECHEC', 'Boîte pleine'),
            'Nadia Haddad': ('ECHEC', 'Aucune adresse e-mail')})
        self.assertEqual(self.frise()['echecs'], 3)
        self.reserver('sophie@exemple.fr', 'boite-pleine@echec.test')
        self.renvoyer(envoi)
        self.assertEqual([m.to for m in mail.outbox], [['sophie@exemple.fr']])
        self.assertEqual(self.frise()['echecs'], 2)

    @override_settings(RECETTE_EMAILS=False)
    def test_hors_recette_adresses_ordinaires(self):
        self.programmer()
        self.reserver('introuvable@echec.test', 'boite-pleine@echec.test')
        self.assertEqual(self.partir(), ['boite-pleine@echec.test', 'introuvable@echec.test', 'nadia@exemple.fr'])
        self.assertEqual(self.frise()['echecs'], 0)

    def test_fonctions_de_recette(self):
        with override_settings(RECETTE_EMAILS=False):
            self.assertIsNone(verif.echec_simule('introuvable@echec.test'))
            self.assertFalse(verif.sans_adresse_simulee('sans-adresse@echec.test'))
        with override_settings(RECETTE_EMAILS=True):
            self.assertEqual(verif.echec_simule('Introuvable@echec.test'), 'INTROUVABLE')
            self.assertIsNone(verif.echec_simule('paul@exemple.fr'))
            self.assertEqual(auto.MOTIFS_SIMULES['BOITE_PLEINE'], 'Boîte pleine')
