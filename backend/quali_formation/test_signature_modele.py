"""SCRUM-249 « Ajouter la signature en bas d'un modèle dans la Bibliothèque » : champ `signature` d'un document type
(PUT / GET /modeles/<type>, liste des documents types), refus (400), rétablissement, copie pour une formation."""

import io

from django.test import Client, SimpleTestCase, TestCase
from docx import Document

from quali_formation.models import Formation, ModeleFormation, ModeleGenerique
from quali_formation.signature import SIGNABLES, SignatureRefusee, controler
from quali_formation.tests import connecter

# Bloc de signature ajouté par l'éditeur en bas du document (zones de l'entreprise et de l'organisme)
BLOC = ('<div class="sigz" data-signataires="entreprise,organisme" data-ordre="libre"><p>Pour l\'entreprise '
        '{{client_signataire}}</p><p>Pour l\'organisme {{org_representant}}</p></div>')
CONVENTION = f'<h1>Convention de formation</h1><p>Entre {{{{client_nom}}}}</p>{BLOC}'
SIGNATURE = {'signataires': ['entreprise', 'organisme'], 'ordre': 'libre', 'verification': 'email',
             'expiration_jours': 14, 'relance_jours': 3}


class ReglesSignatureTests(SimpleTestCase):
    def test_documents_a_signer_rg_s01_sans_l_attestation_d_assiduite(self):
        self.assertEqual(SIGNABLES, ('CONVENTION', 'CONTRAT', 'CONTRAT_SOUS_TRAITANCE', 'ATTESTATION', 'CERTIFICAT'))
        for type_modele in ('ATTESTATION_ASSIDUITE', 'CONVOCATION', 'PROGRAMME', 'CGV'):
            with self.assertRaises(SignatureRefusee):
                controler(type_modele, SIGNATURE)

    def test_ordre_des_signataires_garde_tel_quel_sans_doublon(self):
        # SCRUM-249 (compléments) : liste ordonnée (« Qui signe en premier ? »)
        signature = {**SIGNATURE, 'signataires': ['organisme', 'apprenant', 'organisme']}
        self.assertEqual(controler('CONTRAT', signature)['signataires'], ['organisme', 'apprenant'])
        self.assertIsNone(controler('CONVOCATION', None))

    def test_valeurs_refusees(self):
        cas = [
            ('CONVOCATION', SIGNATURE, 'DOCUMENT_NON_SIGNABLE'),
            ('CONVENTION', {**SIGNATURE, 'signataires': []}, 'SIGNATURE_SANS_SIGNATAIRE'),
            ('CONVENTION', {**SIGNATURE, 'signataires': ['directeur']}, 'SIGNATURE_INVALIDE'),
            ('CONVENTION', {**SIGNATURE, 'signataires': 'organisme'}, 'SIGNATURE_INVALIDE'),
            ('CONVENTION', {**SIGNATURE, 'ordre': 'aleatoire'}, 'SIGNATURE_INVALIDE'),
            ('CONVENTION', {**SIGNATURE, 'verification': 'courrier'}, 'SIGNATURE_INVALIDE'),
            ('CONVENTION', {**SIGNATURE, 'expiration_jours': 10}, 'SIGNATURE_INVALIDE'),
            ('CONVENTION', {**SIGNATURE, 'relance_jours': True}, 'SIGNATURE_INVALIDE'),
            ('CONVENTION', {**SIGNATURE, 'expiration_jours': '14'}, 'SIGNATURE_INVALIDE'),
            ('CONVENTION', {'signataires': ['organisme']}, 'SIGNATURE_INVALIDE'),
            ('CONVENTION', 'oui', 'SIGNATURE_INVALIDE'),
        ]
        for type_modele, signature, code in cas:
            with self.subTest(signature=signature), self.assertRaises(SignatureRefusee) as refus:
                controler(type_modele, signature)
            self.assertEqual(refus.exception.code, code)


class SignatureModeleTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def enregistrer(self, type_modele='CONVENTION', **donnees):
        return self.client.put(f'/modeles/{type_modele}', {'contenu': CONVENTION, **donnees},
                               content_type='application/json')

    def test_ca7_signature_enregistree_avec_le_modele_et_relue(self):
        reponse = self.enregistrer(signature=SIGNATURE)
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json()['signature'], SIGNATURE)
        relu = self.client.get('/modeles/CONVENTION').json()
        self.assertEqual(relu['signature'], SIGNATURE)
        self.assertIn('class="sigz"', relu['contenu'])
        self.assertTrue(relu['signable'])
        ordonne = {**SIGNATURE, 'signataires': ['entreprise', 'apprenant', 'organisme'], 'ordre': 'ordonne',
                   'verification': 'aucune', 'expiration_jours': 30, 'relance_jours': 0}
        self.enregistrer(signature=ordonne)
        self.assertEqual(self.client.get('/modeles/CONVENTION').json()['signature'], ordonne)
        # Ordre choisi conservé à la relecture (organisme en premier)
        premier_organisme = {**ordonne, 'signataires': ['organisme', 'apprenant', 'entreprise']}
        self.enregistrer(signature=premier_organisme)
        self.assertEqual(self.client.get('/modeles/CONVENTION').json()['signature']['signataires'],
                         ['organisme', 'apprenant', 'entreprise'])

    def test_ca7_liste_des_documents_types_a_signer(self):
        self.enregistrer(signature=SIGNATURE)
        modeles = {m['type']: m for m in self.client.get('/modeles/').json()['modeles']}
        self.assertEqual(modeles['CONVENTION']['signature'], SIGNATURE)
        self.assertIsNone(modeles['CONTRAT']['signature'])
        signables = {t for t, m in modeles.items() if m['signable']}
        self.assertEqual(signables, {'CONVENTION', 'CONTRAT', 'CONTRAT_SOUS_TRAITANCE', 'ATTESTATION', 'CERTIFICAT'})

    def test_ca6_signature_retiree(self):
        self.enregistrer(signature=SIGNATURE)
        reponse = self.enregistrer(contenu='<h1>Convention de formation</h1>', signature=None)
        self.assertIsNone(reponse.json()['signature'])
        self.assertIsNone(ModeleGenerique.objects.get(proprietaire=self.compte, type='CONVENTION').signature)

    def test_sans_champ_signature_la_signature_est_gardee(self):
        self.enregistrer(signature=SIGNATURE)
        self.assertEqual(self.enregistrer().json()['signature'], SIGNATURE)
        self.assertIsNone(self.enregistrer('CONTRAT').json()['signature'])

    def test_refus_400(self):
        cas = [
            ('CONVOCATION', SIGNATURE, 'DOCUMENT_NON_SIGNABLE'),
            ('CONVENTION', {**SIGNATURE, 'signataires': []}, 'SIGNATURE_SANS_SIGNATAIRE'),
            ('CONVENTION', {**SIGNATURE, 'verification': 'courrier'}, 'SIGNATURE_INVALIDE'),
        ]
        for type_modele, signature, code in cas:
            with self.subTest(code=code):
                reponse = self.enregistrer(type_modele, signature=signature)
                self.assertEqual(reponse.status_code, 400)
                self.assertEqual(reponse.json()['code'], code)
        self.assertFalse(ModeleGenerique.objects.filter(proprietaire=self.compte).exists())
        self.assertEqual(self.client.put('/modeles/CONVOCATION', {'contenu': '<p>x</p>', 'signature': None},
                                         content_type='application/json').status_code, 200)

    def test_non_connecte_401(self):
        reponse = Client().put('/modeles/CONVENTION', {'contenu': CONVENTION, 'signature': SIGNATURE},
                               content_type='application/json')
        self.assertEqual(reponse.status_code, 401)

    def test_modele_d_origine_sans_signature_et_retablir_la_retire(self):
        self.assertIsNone(self.client.get('/modeles/CONVENTION').json()['signature'])
        self.enregistrer(signature=SIGNATURE)
        retabli = self.client.post('/modeles/CONVENTION/reinitialiser').json()
        self.assertIsNone(retabli['signature'])
        self.assertIsNone(self.client.get('/modeles/CONVENTION').json()['signature'])

    def formation(self):
        return Formation.objects.create(reference='F-1', intitule='Management d\'équipe', proprietaire=self.compte)

    def test_copie_pour_une_formation_garde_le_bloc_et_la_signature(self):
        self.enregistrer(signature=SIGNATURE)
        formation = self.formation()
        document_type = self.client.get('/modeles/CONVENTION').json()
        reponse = self.client.post(f'/formations/{formation.pk}/modeles/CONVENTION/',
                                   {'contenu': document_type['contenu']}, content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual(reponse.json()['signature'], SIGNATURE)
        copie = ModeleFormation.objects.get(formation=formation, type='CONVENTION')
        self.assertEqual(copie.signature, SIGNATURE)
        self.assertIn(BLOC, copie.contenu)
        relue = self.client.get(f'/formations/{formation.pk}/modeles/CONVENTION/').json()
        self.assertEqual(relue['signature'], SIGNATURE)

    def test_copie_sans_signature_puis_retablir_le_document_type(self):
        formation = self.formation()
        url = f'/formations/{formation.pk}/modeles/CONVENTION/'
        self.assertIsNone(self.client.post(url, {'contenu': '<h1>Convention</h1>'},
                                           content_type='application/json').json()['signature'])
        self.enregistrer(signature=SIGNATURE)
        retabli = self.client.post(f'{url}reinitialiser').json()
        self.assertEqual(retabli['signature'], SIGNATURE)
        self.assertIn(BLOC, retabli['contenu'])
        # Modifier la copie garde sa signature
        self.assertEqual(self.client.put(url, {'contenu': retabli['contenu']},
                                         content_type='application/json').json()['signature'], SIGNATURE)

    def test_document_avec_ses_zones_exporte_en_word(self):
        self.enregistrer(signature=SIGNATURE)
        reponse = self.client.get('/modeles/CONVENTION/export.docx')
        self.assertEqual(reponse.status_code, 200)
        texte = ' | '.join(p.text for p in Document(io.BytesIO(reponse.content)).paragraphs)
        self.assertIn("Pour l'organisme {{org_representant}}", texte)
