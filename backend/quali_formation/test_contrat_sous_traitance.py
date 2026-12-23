"""RG-M01 : nouveau document type « Contrat de sous-traitance » (RG-S01, RG-S04 : à signer, pour le formateur externe
de la session). La feuille d'émargement reste un document type, sans signature électronique (décision BA du
04/12/2026)."""

import json
from datetime import date, time
from decimal import Decimal
from types import SimpleNamespace

from django.test import TestCase

from quali_formation.envois import EnvoiService
from quali_formation.envois_automatiques import _contexte
from quali_formation.models import (
    Apprenant,
    DocumentGenere,
    Formateur,
    Formation,
    ModeleFormation,
    ModeleGenerique,
    Session,
    TypeModele,
)
from quali_formation.tests import connecter

SIGNATURE = {'signataires': ['formateur', 'organisme'], 'ordre': 'libre', 'verification': 'email',
             'expiration_jours': 14, 'relance_jours': 3}


class ContratSousTraitanceTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='Management d’équipe',
                                                  proprietaire=self.compte, duree_heures=Decimal(14))
        apprenant = Apprenant.objects.create(organisme=self.organisme, prenom='Paul', nom='Garnier',
                                             email='paul@exemple.fr')
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2026, 11, 23),
                                              date_fin=date(2026, 11, 24), heure_debut=time(9), heure_fin=time(17),
                                              lieu='Lyon')
        self.session.apprenants.add(apprenant)

    def formateur(self, prenom, nom, statut, specialites=''):
        formateur = Formateur.objects.create(prenom=prenom, nom=nom, email=f'{prenom.lower()}@exemple.fr',
                                             statut=statut, specialites=specialites, organisme=self.organisme)
        self.session.formateurs.add(formateur)
        return formateur

    def generer(self, type_modele):
        return self.client.post(f'/sessions/{self.session.pk}/documents/{type_modele}/generer')

    def documents(self, type_modele):
        return list(DocumentGenere.objects.filter(session=self.session, type=type_modele).order_by('id'))

    def enregistrer(self, type_modele, signature):
        return self.client.put(f'/modeles/{type_modele}', {'contenu': '<h1>Document</h1>', 'signature': signature},
                               content_type='application/json')

    def test_ca10_dans_les_documents_types_a_signer_texte_du_prototype(self):
        modeles = {m['type']: m for m in self.client.get('/modeles/').json()['modeles']}
        self.assertEqual(len(modeles), 10)  # SCRUM-297 : + le règlement intérieur
        contrat = modeles['CONTRAT_SOUS_TRAITANCE']
        self.assertEqual((contrat['nom'], contrat['statut'], contrat['signable']),
                         ('Contrat de sous-traitance', 'ORIGINE', True))
        for texte in ('CONTRAT DE SOUS-TRAITANCE', 'Article 2 – Engagements du sous-traitant', 'indicateur 27',
                      'Article 4 – Rémunération', 'Article 5 – Annulation'):
            self.assertIn(texte, contrat['contenu'])
        self.assertTrue(all(v['libelle'] != v['code'] for v in contrat['variables']))  # toutes au dictionnaire

    def test_signature_du_contrat_enregistree(self):
        reponse = self.enregistrer('CONTRAT_SOUS_TRAITANCE', SIGNATURE)
        self.assertEqual((reponse.status_code, reponse.json()['signature']), (200, SIGNATURE))

    def test_feuille_d_emargement_document_type_sans_signature_electronique(self):
        modeles = {m['type']: m for m in self.client.get('/modeles/').json()['modeles']}
        self.assertEqual((modeles['EMARGEMENT']['nom'], modeles['EMARGEMENT']['signable']),
                         ("Feuille d'émargement", False))
        reponse = self.enregistrer('EMARGEMENT', SIGNATURE)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DOCUMENT_NON_SIGNABLE'))
        self.assertFalse(ModeleGenerique.objects.filter(type=TypeModele.EMARGEMENT).exists())

    def test_ca10_un_contrat_par_formateur_externe_seulement(self):
        self.formateur('Claire', 'Martin', Formateur.Statut.SALARIE)
        self.formateur('Nadia', 'Benali', Formateur.Statut.SOUS_TRAITANT, 'Management, communication')
        reponse = self.generer('contrat_sous_traitance')
        self.assertEqual((reponse.status_code, reponse.json()['nombre']), (201, 1))
        (contrat,) = self.documents('CONTRAT_SOUS_TRAITANCE')
        self.assertEqual(contrat.destinataire, 'Nadia Benali')
        self.assertTrue(contrat.numero.startswith('CST-'))
        self.assertIn('<b>Nadia Benali</b>', contrat.contenu)
        self.assertNotIn('Claire Martin', contrat.contenu)
        self.assertIn('Management, communication', contrat.contenu)
        self.assertIsNone(contrat.apprenant)
        self.assertTrue(bytes(contrat.fichier).startswith(b'%PDF'))

    def test_sans_formateur_externe_rien_a_generer(self):
        self.formateur('Claire', 'Martin', Formateur.Statut.SALARIE)
        reponse = self.generer('CONTRAT_SOUS_TRAITANCE')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'SANS_FORMATEUR_EXTERNE'))
        self.assertEqual(self.documents('CONTRAT_SOUS_TRAITANCE'), [])

    def test_generable_sans_apprenant(self):
        self.session.apprenants.clear()
        self.formateur('Nadia', 'Benali', Formateur.Statut.SOUS_TRAITANT)
        self.assertEqual(self.generer('CONTRAT_SOUS_TRAITANCE').status_code, 201)

    def test_feuille_d_emargement_toujours_generee_avec_son_modele(self):
        self.assertEqual(self.generer('EMARGEMENT').status_code, 201)
        (feuille,) = self.documents('EMARGEMENT')
        self.assertIn('<table class="emargement">', feuille.contenu)
        self.assertIn('Paul Garnier', feuille.contenu)

    def test_envoi_par_e_mail_au_formateur_nomme_dans_le_contrat(self):
        nadia = self.formateur('Nadia', 'Benali', Formateur.Statut.SOUS_TRAITANT)
        destinataire = SimpleNamespace(apprenant=None, entreprise=None, formateur=nadia)
        contexte = _contexte(self.session, self.organisme, destinataire, TypeModele.CONTRAT_SOUS_TRAITANCE, [])
        self.assertEqual(contexte.formateur, nadia)
        convocation = _contexte(self.session, self.organisme, destinataire, TypeModele.CONVOCATION, [])
        self.assertIsNone(convocation.formateur)

    def test_propose_dans_un_envoi_de_la_session(self):
        self.assertEqual(EnvoiService._document_choisi('CONTRAT_SOUS_TRAITANCE', self.session),
                         ('CONTRAT_SOUS_TRAITANCE', 'Contrat de sous-traitance'))

    def test_duplicable_pour_une_formation(self):
        reponse = self.client.post(f'/formations/{self.formation.pk}/documents/', json.dumps(
            {'type': 'DOCUMENT', 'depart': 'BIBLIOTHEQUE', 'modele': 'CONTRAT_SOUS_TRAITANCE', 'contenu': '<p>Contrat</p>'}),
            content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        self.assertTrue(ModeleFormation.objects.filter(formation=self.formation,
                                                       type=TypeModele.CONTRAT_SOUS_TRAITANCE).exists())
