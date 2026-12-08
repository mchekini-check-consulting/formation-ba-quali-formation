"""SCRUM-267 (E12), PR 1 : nouveau modèle « Feuille d'émargement » dans la Bibliothèque (RG-E49, RG-M23, RG-M30,
RG-M35) et bouton « Importer ▾ » de la feuille (modèle de la formation, .docx de l'ordinateur, retour au modèle par
défaut). Fichiers Word fabriqués avec python-docx ; l'heure est simulée (emargement.maintenant)."""

import io
import json

from django.core.files.uploadedfile import SimpleUploadedFile
from docx import Document

from quali_formation.envois import EnvoiService, document_cree
from quali_formation.models import (
    FeuilleEmargement,
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    ModificationEmargement,
    Variable,
)
from quali_formation.test_emargement import LUNDI, SIGNATURE, Base, a

MARDI_ISO = '2026-12-08'


def docx(*paragraphes, tableau=None):
    """Un vrai fichier Word : des paragraphes, et un tableau (lignes de cases) si `tableau`."""
    document = Document()
    for texte in paragraphes:
        document.add_paragraph(texte)
    if tableau:
        table = document.add_table(rows=len(tableau), cols=len(tableau[0]))
        for i, ligne in enumerate(tableau):
            for j, texte in enumerate(ligne):
                table.cell(i, j).text = texte
    sortie = io.BytesIO()
    document.save(sortie)
    return sortie.getvalue()


COMPLET = ('{org_nom} · NDA {org_nda}', 'FEUILLE DE PRÉSENCE', 'Formation : {formation_intitule}',
           '{demi_journee_date} · {demi_journee_horaires} · {demi_journee_lieu}', '{emargement_tableau}', 'Bas de page')


class ModeleBase(Base):
    def url(self, feuille, suite=''):
        return f'/sessions/{self.session.pk}/emargement/{feuille.pk}/{suite}'

    def detail(self, feuille):
        return self.client.get(self.url(feuille)).json()

    def copie(self, nom, contenu='<h1>FEUILLE {{formation_intitule}}</h1><div class="emtab"><p>{{emargement_tableau}}</p></div>'):
        reponse = self.client.post(f'/formations/{self.formation.pk}/documents/', json.dumps({
            'type': 'DOCUMENT', 'depart': 'BIBLIOTHEQUE', 'modele': 'EMARGEMENT', 'nom': nom, 'contenu': contenu}),
            content_type='application/json')
        return reponse

    def choisir(self, feuille, **donnees):
        return self.client.post(self.url(feuille, 'modele'), json.dumps(donnees), content_type='application/json')

    def importer(self, feuille, contenu, nom='Ma feuille.docx'):
        return self.client.post(self.url(feuille, 'modele/import'), {'fichier': SimpleUploadedFile(nom, contenu)})


class NouveauModeleTests(ModeleBase):
    def test_nouveau_modele_d_origine_et_ses_variables(self):
        origine = ModeleOrigine.objects.get(type='EMARGEMENT')
        self.assertEqual(origine.version, 3)  # présentation de Feuille-emargement-proposition.pdf (migration 0055)
        for morceau in ('{{demi_journee_date}}', '{{demi_journee_horaires}}', '{{demi_journee_lieu}}',
                        '{{demi_journee_formateur}}', '{{org_initiales}}', '{{org_nom}}',
                        '<div class="emtab"><p>{{emargement_tableau}}</p></div>', '{{formation_intitule}}'):
            self.assertIn(morceau, origine.contenu)
        self.assertNotIn('session_date_debut', origine.contenu)  # plus l'ancien modèle de toute la session
        self.assertEqual(set(Variable.objects.filter(code__startswith='demi_journee_').values_list('categorie', flat=True)),
                         {'Session'})
        self.assertEqual(Variable.objects.get(code='org_initiales').categorie, 'Organisme')

    def test_rg_m23_plusieurs_modeles_de_feuille_pour_une_formation_avec_un_nom(self):
        self.assertEqual(self.copie('Feuille Lyon').status_code, 201)
        self.assertEqual(self.copie('Feuille à distance').status_code, 201)
        self.assertEqual(self.copie('').json()['code'], 'NOM_OBLIGATOIRE')
        copies = ModeleFormation.objects.filter(formation=self.formation, type='EMARGEMENT')
        self.assertEqual(sorted(c.nom for c in copies), ['Feuille Lyon', 'Feuille à distance'])
        dossier = self.client.get(f'/formations/{self.formation.pk}/modeles/').json()['modeles']
        self.assertEqual(sorted(m['nom'] for m in dossier if m['type'] == 'EMARGEMENT'), ['Feuille Lyon', 'Feuille à distance'])
        # « Dupliquer » propose toutes les formations pour la feuille d'émargement
        dupliquer = self.client.get('/modeles/EMARGEMENT/formations').json()
        self.assertEqual((len(dupliquer['disponibles']), dupliquer['deja_crees']), (1, []))

    def test_rg_m35_la_feuille_n_est_pas_dans_les_documents_de_la_session(self):
        copie = self.copie('Feuille Lyon').json()
        self.assertIsNone(EnvoiService._document_choisi('EMARGEMENT', self.session))
        self.assertIsNone(document_cree(self.session, f"formation-{copie['id']}"))
        self.assertEqual(EnvoiService._document_choisi('CONVOCATION', self.session), ('CONVOCATION', 'Convocation'))


class ModeleDeLaFeuilleTests(ModeleBase):
    def test_ca1_par_defaut_le_modele_des_documents_types_et_son_haut_de_page(self):
        detail = self.detail(self.feuille())
        self.assertEqual(detail['modele'], {'source': 'DEFAUT', 'nom': 'Feuille d’émargement (Documents types)'})
        self.assertIn("FEUILLE D'ÉMARGEMENT", detail['presentation']['avant'])
        self.assertIn('07/12/2026 · Matin', detail['presentation']['avant'])
        self.assertIn('9h00 – 12h30', detail['presentation']['avant'])
        self.assertIn('En salle · Lyon, salle A', detail['presentation']['avant'])
        self.assertNotIn('{{', detail['presentation']['avant'])
        self.assertIn('Nadia Benali', detail['presentation']['avant'])  # formateur de la demi-journée
        self.assertIn('>CC<', detail['presentation']['avant'])  # initiales du centre, à la place du logo
        self.assertEqual(detail['presentation']['apres'], '')  # la mention des preuves est dans le pied du PDF
        self.assertEqual(detail['modifiable']['modele'], True)

    def test_ca1_version_personnalisee_de_l_organisme(self):
        ModeleGenerique.objects.create(proprietaire=self.compte, type='EMARGEMENT', statut='PERSONNALISE',
                                       contenu='<h1>NOTRE FEUILLE</h1><p>{{emargement_tableau}}</p>')
        self.assertIn('NOTRE FEUILLE', self.detail(self.feuille())['presentation']['avant'])

    def test_ca2_depuis_la_formation_la_liste_ou_rien(self):
        self.assertEqual(self.detail(self.feuille())['modeles_formation'], [])
        self.copie('Feuille Lyon')
        (modele,) = self.detail(self.feuille())['modeles_formation']
        self.assertEqual(modele['nom'], 'Feuille Lyon')
        self.assertIn('date_maj', modele)

    def test_ca5_ca6_le_modele_choisi_vaut_pour_les_feuilles_pas_lancees_et_retour_au_defaut(self):
        self.heure(a(LUNDI, 9))
        lancee = self.feuille()
        self.lancer(lancee)
        copie = self.copie('Feuille Lyon').json()
        mardi = FeuilleEmargement.objects.get(session=self.session, date=MARDI_ISO, periode='MATIN')
        reponse = self.choisir(mardi, source='FORMATION', modele=copie['id'])
        self.assertEqual(reponse.json()['message'],
                         'Modèle « Feuille Lyon » utilisé pour les feuilles pas encore lancées de la session.')
        self.assertEqual(self.detail(mardi)['modele'], {'source': 'FORMATION', 'nom': 'Feuille Lyon'})
        apres_midi = FeuilleEmargement.objects.get(session=self.session, date=LUNDI, periode='APRES_MIDI')
        self.assertEqual(self.detail(apres_midi)['modele']['nom'], 'Feuille Lyon')
        lancee.refresh_from_db()
        self.assertEqual(lancee.modele_nom, 'Feuille d’émargement (Documents types)')  # garde son modèle de lancement
        self.assertEqual(self.detail(lancee)['modele']['source'], 'LANCEMENT')
        self.assertEqual(self.choisir(mardi, source='DEFAUT').json()['modele']['source'], 'DEFAUT')

    def test_ca7_feuille_en_cours_ou_cloturee_pas_de_changement(self):
        self.heure(a(LUNDI, 9))
        feuille = self.feuille()
        self.lancer(feuille)
        self.assertEqual(self.detail(feuille)['modifiable']['modele'], False)
        self.assertEqual(self.choisir(feuille, source='DEFAUT').json()['code'], 'FEUILLE_LANCEE')
        self.assertEqual(self.importer(feuille, docx(*COMPLET)).json()['code'], 'FEUILLE_LANCEE')

    def test_choix_invalides(self):
        feuille = self.feuille()
        self.assertEqual(self.choisir(feuille, source='AUTRE').json()['code'], 'SOURCE_INVALIDE')
        self.assertEqual(self.choisir(feuille, source='FORMATION', modele=999999).status_code, 404)

    def test_changement_trace(self):
        self.compte.prenom, self.compte.nom = 'Camille', 'Leroy'
        self.compte.save()
        feuille = self.feuille()
        self.choisir(feuille, source='DEFAUT')
        (trace,) = ModificationEmargement.objects.filter(feuille=feuille, action='MODELE')
        self.assertEqual((trace.par, trace.precision), (self.compte, 'Feuille d’émargement (Documents types)'))
        self.assertEqual(self.detail(feuille)['modifications'][0]['texte'],
                         'Modèle de la feuille changé pour la session : Feuille d’émargement (Documents types)')


class ImportTests(ModeleBase):
    def test_ca3_pdf_doc_ou_docx_sans_le_tableau_refuses(self):
        feuille = self.feuille()
        for nom, contenu, code in (('feuille.pdf', b'%PDF-1.4', 'FORMAT_INVALIDE'), ('feuille.doc', b'ancien', 'FORMAT_INVALIDE'),
                                   ('feuille.docx', docx('Sans tableau'), 'SANS_TABLEAU'),
                                   ('feuille.docx', b'pas un docx', 'FICHIER_ILLISIBLE')):
            with self.subTest(nom=nom, code=code):
                reponse = self.importer(feuille, contenu, nom)
                self.assertEqual((reponse.status_code, reponse.json()['code']), (400, code))
        self.assertIn('{emargement_tableau}', self.importer(feuille, docx('x'), 'f.docx').json()['detail'])
        self.assertEqual(self.detail(feuille)['modele']['source'], 'DEFAUT')

    def test_ca4_docx_sans_nda_avertissement_mais_accepte(self):
        feuille = self.feuille()
        sans_nda = [p.replace(' · NDA {org_nda}', '') for p in COMPLET]
        reponse = self.importer(feuille, docx(*sans_nda), 'Feuille du centre.docx')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json()['avertissements'],
                         ['Il manque le numéro de déclaration d’activité (NDA) : vérifiez votre modèle avant de l’utiliser.'])
        self.assertEqual(self.detail(feuille)['modele'], {'source': 'IMPORT', 'nom': 'Feuille du centre.docx'})
        self.assertFalse(ModeleFormation.objects.filter(type='EMARGEMENT').exists())  # pas dans la Bibliothèque

    def test_docx_complet_tableaux_gardes_et_variables_remplies(self):
        feuille = self.feuille()
        reponse = self.importer(feuille, docx(*COMPLET, tableau=[['Formation', '{formation_intitule}']]))
        self.assertEqual(reponse.json()['avertissements'], [])
        avant = self.detail(feuille)['presentation']['avant']
        self.assertIn('FEUILLE DE PRÉSENCE', avant)
        self.assertIn('07/12/2026 · Matin', avant)
        self.assertEqual(self.detail(feuille)['presentation']['apres'].count('<table>'), 1)  # tableau Word gardé
        self.assertIn('Excel intermédiaire', self.detail(feuille)['presentation']['apres'])

    def test_rien_de_personnel_ni_le_nom_du_fichier_dans_les_journaux(self):
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.importer(self.feuille(), docx(*COMPLET), 'Feuille Dupont confidentielle.docx')
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        self.assertNotIn('Dupont', journal)
        self.assertIn('Modèle de la feuille d\'émargement importé', journal)

    def test_lancement_garde_le_modele_importe(self):
        self.heure(a(LUNDI, 9))
        feuille = self.feuille()
        self.importer(feuille, docx(*COMPLET), 'Importé.docx')
        self.lancer(feuille)
        feuille.refresh_from_db()
        self.assertEqual(feuille.modele_nom, 'Importé.docx')
        self.assertIn('FEUILLE DE PRÉSENCE', feuille.modele_contenu)
        self.assertEqual(feuille.signature_formateur, SIGNATURE)
