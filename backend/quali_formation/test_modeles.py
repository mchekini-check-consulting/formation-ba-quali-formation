"""SCRUM-210 « Accéder aux modèles par dossiers » : la liste des modèles proposés (RG2).
Le compteur GET /modeles/resume a été retiré par SCRUM-234 (Bibliothèque : test_bibliotheque.py)."""

from django.test import SimpleTestCase

from quali_formation.models import TypeModele


class TypeModeleTests(SimpleTestCase):
    def test_rg2_seulement_les_4_modeles_proposes(self):
        self.assertEqual([(t.value, t.label) for t in TypeModele], [
            ('CONVENTION', 'Convention de formation'),
            ('CONTRAT', 'Contrat de formation'),
            ('CONVOCATION', 'Convocation'),
            ('ATTESTATION', 'Attestation de fin de formation'),
        ])
