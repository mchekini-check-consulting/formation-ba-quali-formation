"""SCRUM-210 « Accéder aux modèles par dossiers » : la liste des modèles proposés (RG2).
Le compteur GET /modeles/resume a été retiré par SCRUM-234 (Bibliothèque : test_bibliotheque.py)."""

from django.test import SimpleTestCase

from quali_formation.models import TypeModele


class TypeModeleTests(SimpleTestCase):
    def test_rg2_seulement_ces_modeles_dans_l_ordre_d_affichage(self):
        self.assertEqual([(t.value, t.label) for t in TypeModele], [
            ('PROGRAMME', 'Programme de la formation'),
            ('CGV', 'Conditions générales de vente'),
            ('REGLEMENT', 'Règlement intérieur'),  # SCRUM-297
            ('CONVENTION', 'Convention de formation'),
            ('CONTRAT', 'Contrat de formation'),
            ('CONVOCATION', 'Convocation'),
            ('CONTRAT_SOUS_TRAITANCE', 'Contrat de sous-traitance'),
            ('EMARGEMENT', "Feuille d'émargement"),
            ('ATTESTATION', 'Attestation de fin de formation'),
            ('CERTIFICAT', 'Certificat de réalisation'),
        ])
