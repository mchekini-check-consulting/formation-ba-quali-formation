"""Évolution SCRUM-249 / SCRUM-262 : signature électronique sur un modèle de la formation (dossier de la formation dans
la Bibliothèque). Une copie faite avant l'ajout de la signature peut en recevoir une, enregistrée avec le modèle de la
formation (PUT /formations/<id>/modeles/<type>/), sans toucher au document type ; l'envoi pour signature la prend."""

from django.test import Client

from quali_formation.models import (
    Formation,
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    TypeModele,
)
from quali_formation.test_envoyer_signature import REGLAGE, Base, zones
from quali_formation.tests import connecter

CONTRAT = {**REGLAGE, 'signataires': ['apprenant', 'organisme']}


class SignatureModeleFormationTests(Base):
    def setUp(self):
        super().setUp()
        self.url = f'/formations/{self.formation.pk}/modeles/CONTRAT/'
        # Copie du contrat faite AVANT l'ajout de toute signature : sans zone ni signature
        self.origine = ModeleOrigine.objects.get(type=TypeModele.CONTRAT).contenu
        copie = self.client.post(self.url, {'contenu': self.origine}, content_type='application/json')
        self.assertEqual((copie.status_code, copie.json()['signature']), (201, None))

    def enregistrer(self, **donnees):
        return self.client.put(self.url, {'contenu': self.origine, **donnees}, content_type='application/json')

    def test_sans_signature_l_envoi_est_bloque_sans_zone(self):
        fenetre = self.preparer('CONTRAT', formation=self.formation.pk)
        self.assertEqual((fenetre['version'], fenetre['blocage']['code']), ('Modèle de la formation', 'SANS_ZONE'))

    def test_ajout_de_la_signature_sur_le_modele_de_la_formation_puis_envoi(self):
        reponse = self.enregistrer(contenu=self.origine + zones('apprenant', 'organisme'), signature=CONTRAT)
        self.assertEqual((reponse.status_code, reponse.json()['signature']), (200, CONTRAT))
        relu = self.client.get(self.url).json()
        self.assertEqual(relu['signature'], CONTRAT)
        self.assertIn('class="sigz"', relu['contenu'])
        # L'envoi prend le modèle de la formation avec sa signature : plus de blocage, le particulier est proposé
        fenetre = self.preparer('CONTRAT', formation=self.formation.pk)
        self.assertEqual((fenetre['version'], fenetre['blocage']), ('Modèle de la formation', None))
        self.assertEqual(fenetre['signataires'], ['apprenant', 'organisme'])
        self.assertEqual([p['nom'] for p in fenetre['personnes']], ['Paul Garnier'])
        # Aussi depuis Documents types (sans formation) : la session de la formation prend son modèle
        self.assertEqual(self.preparer('CONTRAT', session=self.session.pk)['version'], 'Modèle de la formation')

    def test_le_document_type_n_est_pas_modifie(self):
        self.client.put('/modeles/CONTRAT', {'contenu': '<h1>Contrat du compte</h1>'}, content_type='application/json')
        self.enregistrer(contenu=self.origine + zones('apprenant', 'organisme'), signature=CONTRAT)
        generique = ModeleGenerique.objects.get(proprietaire=self.compte, type=TypeModele.CONTRAT)
        self.assertEqual((generique.contenu, generique.signature), ('<h1>Contrat du compte</h1>', None))
        self.assertIsNone(self.client.get('/modeles/CONTRAT').json()['signature'])

    def test_sans_champ_la_signature_est_gardee_null_la_retire(self):
        self.enregistrer(contenu=self.origine + zones('apprenant', 'organisme'), signature=CONTRAT)
        self.assertEqual(self.enregistrer().json()['signature'], CONTRAT)
        self.assertIsNone(self.enregistrer(signature=None).json()['signature'])
        self.assertIsNone(ModeleFormation.objects.get(formation=self.formation, type='CONTRAT').signature)

    def test_reglages_refuses_comme_dans_documents_types(self):
        cas = [({**CONTRAT, 'signataires': []}, 'SIGNATURE_SANS_SIGNATAIRE'),
               ({**CONTRAT, 'verification': 'courrier'}, 'SIGNATURE_INVALIDE')]
        for signature, code in cas:
            with self.subTest(code=code):
                reponse = self.enregistrer(signature=signature)
                self.assertEqual((reponse.status_code, reponse.json()['code']), (400, code))
        self.assertIsNone(ModeleFormation.objects.get(formation=self.formation, type='CONTRAT').signature)

    def test_type_non_signable_refuse(self):
        url = f'/formations/{self.formation.pk}/modeles/PROGRAMME/'
        self.client.post(url, {'contenu': '<h1>Programme</h1>'}, content_type='application/json')
        reponse = self.client.put(url, {'contenu': '<h1>Programme</h1>', 'signature': CONTRAT},
                                  content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DOCUMENT_NON_SIGNABLE'))

    def test_nouvelle_copie_avec_la_signature_reglee_dans_l_editeur(self):
        formation = Formation.objects.create(reference='F-2', intitule='Excel avancé', proprietaire=self.compte)
        url = f'/formations/{formation.pk}/modeles/CONVENTION/'
        reponse = self.client.post(url, {'contenu': '<h1>Convention</h1>' + zones('entreprise', 'organisme'),
                                         'signature': REGLAGE}, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['signature']), (201, REGLAGE))
        # Sans champ : la signature du document type, comme avant
        self.client.put('/modeles/CONTRAT', {'contenu': '<h1>Contrat</h1>', 'signature': CONTRAT},
                        content_type='application/json')
        copie = self.client.post(f'/formations/{formation.pk}/modeles/CONTRAT/', {'contenu': '<h1>Contrat</h1>'},
                                 content_type='application/json')
        self.assertEqual(copie.json()['signature'], CONTRAT)

    def test_autre_organisme_404_et_non_connecte_401(self):
        autre = Client()
        connecter(autre, email='autre@centre.fr')
        reponse = autre.put(self.url, {'contenu': self.origine, 'signature': CONTRAT}, content_type='application/json')
        self.assertEqual(reponse.status_code, 404)
        self.assertEqual(Client().put(self.url, {'contenu': self.origine}, content_type='application/json').status_code, 401)
        self.assertIsNone(ModeleFormation.objects.get(formation=self.formation, type='CONTRAT').signature)
