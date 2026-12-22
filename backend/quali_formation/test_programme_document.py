"""SCRUM-110 (suite) : programme détaillé et objectifs dans le document « Programme de formation » (RG-110-11 à
RG-110-15) : variables {{formation_programme_detaille}} et {{formation_objectifs_liste}}, modèle d'origine version 2
(migration 0061)."""

import importlib
import io
import json
from datetime import date
from decimal import Decimal
from pathlib import Path

from django.apps import apps
from django.test import TestCase
from pypdf import PdfReader

from quali_formation import objectifs
from quali_formation.documents_session import (
    CSS_PDF,
    _valeurs_formation,
    liste_objectifs,
    tableau_programme,
)
from quali_formation.models import (
    DocumentGenere,
    Formation,
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    Sequence,
    Session,
    Variable,
)
from quali_formation.tests import connecter

MIGRATION = importlib.import_module('quali_formation.migrations.0061_programme_detaille_document')
DONNEES = Path(MIGRATION.__file__).resolve().parent.parent / 'donnees_modeles'
V1 = next(m for m in json.loads((DONNEES / 'modeles-origine-nouveaux.json').read_text(encoding='utf-8'))
          if m['type'] == 'PROGRAMME')
V2 = json.loads((DONNEES / 'modele-origine-programme-v2.json').read_text(encoding='utf-8'))
NOUVELLES = ['formation_programme_detaille', 'formation_objectifs_liste']

TETE = ('<table class="programme" repeat="1"><thead><tr><th width="5%">N°</th><th width="30%">Séquence</th>'
        '<th width="11%">Durée</th><th width="14%">Modalité</th><th width="18%">Méthodes et activités</th>'
        '<th width="9%">Objectifs</th><th width="13%">Évaluation</th></tr></thead><tbody>')


def texte_pdf(octets):
    return ' '.join(page.extract_text() for page in PdfReader(io.BytesIO(octets)).pages)


class Base(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.formation = Formation.objects.create(reference='F-110', intitule='Business Analyst', proprietaire=self.compte,
                                                  duree_heures=Decimal(7), modalite='PRESENTIEL',
                                                  valeurs={'objectifs': 'Rédiger une user story\nPrioriser le backlog'})

    def programme(self, sequences, libelles, liens):
        """Séquences (titre, durée, contenu, méthodes, évaluation, modalité) et objectifs reliés par position."""
        crees = [Sequence.objects.create(formation=self.formation, ordre=i, titre=t, duree_heures=Decimal(d), contenu=c,
                                         methodes_activites=m, evaluation=e, modalite=mod)
                 for i, (t, d, c, m, e, mod) in enumerate(sequences)]
        objectifs.remplacer(self.formation, libelles, crees, liens)


class TableauProgrammeTests(Base):
    def test_une_ligne_par_sequence_avec_lettres_tirets_et_total(self):
        self.programme([
            ('Introduction', '2', 'Rôles\net attentes', 'Atelier', 'Quiz', 'PRESENTIEL'),
            ('Atelier', '3.5', '', 'Exercices guidés', '', 'DISTANCIEL_SYNCHRONE'),
            ('Synthèse', '1.5', 'Cas complet', '', '', 'PRESENTIEL'),
        ], ['Identifier', 'Rédiger', 'Prioriser'], [[0, 2], [1], []])
        self.assertEqual(tableau_programme(self.formation), TETE + (
            '<tr><td>1</td><td><b>Introduction</b><br>Rôles<br>et attentes</td><td>2 heures</td><td>Présentiel</td>'
            '<td>Atelier</td><td>A, C</td><td>Quiz</td></tr>'
            '<tr><td>2</td><td><b>Atelier</b></td><td>3,5 heures</td><td>Distanciel synchrone (classe virtuelle)</td>'
            '<td>Exercices guidés</td><td>B</td><td>–</td></tr>'
            '<tr><td>3</td><td><b>Synthèse</b><br>Cas complet</td><td>1,5 heures</td><td>Présentiel</td>'
            '<td>–</td><td>–</td><td>–</td></tr>'
            '<tr class="total"><td colspan="7">3 séquence(s) · 7 h au total</td></tr></tbody></table>'))

    def test_sans_sequence_vide(self):
        self.assertEqual(tableau_programme(self.formation), '')

    def test_texte_saisi_affiche_tel_quel(self):
        self.programme([('<script>alert(1)</script>', '1', 'A & B <b>', 'x<y', 'Q&R', 'PRESENTIEL')],
                       ['Lire & <écrire>'], [[0]])
        tableau = tableau_programme(self.formation)
        self.assertNotIn('<script>', tableau)
        self.assertIn('<b>&lt;script&gt;alert(1)&lt;/script&gt;</b><br>A &amp; B &lt;b&gt;', tableau)
        self.assertIn('<td>x&lt;y</td>', tableau)
        self.assertIn('<td>Q&amp;R</td>', tableau)
        self.assertEqual(liste_objectifs(self.formation),
                         '<ul class="objectifs"><li><b>A.</b> Lire &amp; &lt;écrire&gt;</li></ul>')


class ListeObjectifsTests(Base):
    def test_lettres_dans_l_ordre_puis_decalees_apres_suppression(self):
        self.programme([], ['Identifier', 'Rédiger', 'Prioriser'], [])
        self.assertEqual(liste_objectifs(self.formation), '<ul class="objectifs"><li><b>A.</b> Identifier</li>'
                                                          '<li><b>B.</b> Rédiger</li><li><b>C.</b> Prioriser</li></ul>')
        objectifs.remplacer(self.formation, ['Rédiger', 'Prioriser'], [], [])
        self.assertEqual(liste_objectifs(self.formation), '<ul class="objectifs"><li><b>A.</b> Rédiger</li>'
                                                          '<li><b>B.</b> Prioriser</li></ul>')

    def test_sans_objectif_vide(self):
        self.assertEqual(liste_objectifs(self.formation), '')

    def test_anciennes_variables_inchangees(self):
        # RG-110-14 : convention, contrat, sous-traitance et quiz gardent {{formation_programme}} et {{formation_objectifs}}
        self.programme([('Introduction', '2', 'c', 'm', '', 'PRESENTIEL'), ('Atelier', '3.5', 'c', 'm', '', 'PRESENTIEL')],
                       ['Rédiger une user story', 'Prioriser le backlog'], [[0], [1]])
        valeurs = _valeurs_formation(self.formation)
        self.assertEqual(valeurs['formation_programme'], 'Introduction (2 heures); Atelier (3,5 heures)')
        self.assertEqual(valeurs['formation_objectifs'], 'Rédiger une user story\nPrioriser le backlog')

    def test_une_ligne_de_sequence_ne_se_coupe_pas_entre_deux_pages(self):
        self.assertIn('table.programme tr { page-break-inside: avoid; }', CSS_PDF)


class DocumentProgrammeTests(Base):
    def setUp(self):
        super().setUp()
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2027, 2, 8),
                                              date_fin=date(2027, 2, 8), lieu='Lyon')
        self.programme([('Introduction', '2', 'Rôles et attentes', 'Atelier', 'Quiz', 'PRESENTIEL'),
                        ('User stories', '5', 'Format', 'Exercices', '', 'PRESENTIEL')],
                       ['Rédiger une user story', 'Prioriser le backlog'], [[0], []])

    def generer(self):
        reponse = self.client.post(f'/sessions/{self.session.pk}/documents/PROGRAMME/generer')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return DocumentGenere.objects.get(session=self.session, type='PROGRAMME')

    def test_modele_d_origine_version_2_avec_les_2_variables(self):
        origine = ModeleOrigine.objects.get(type='PROGRAMME')
        self.assertEqual((origine.version, origine.nom), (2, 'Programme de la formation'))
        self.assertEqual(origine.contenu, V2['modele']['contenu_html'])
        self.assertIn('<p>{{formation_objectifs_liste}}</p>', origine.contenu)
        self.assertIn('<p>{{formation_programme_detaille}}</p>', origine.contenu)
        self.assertEqual(list(Variable.objects.filter(code__in=NOUVELLES).order_by('ordre').values_list('code', 'categorie')),
                         [('formation_programme_detaille', 'Formation'), ('formation_objectifs_liste', 'Formation')])

    def test_ca1_ca2_ca3_tableau_objectifs_avec_lettres_et_tiret(self):
        document = self.generer()
        # Le tableau et la liste remplacent leur paragraphe (pas de tableau dans un <p>)
        self.assertIn('</p><ul class="objectifs"><li><b>A.</b> Rédiger une user story</li>', document.contenu)
        self.assertIn('<h3>Contenu de la formation</h3><table class="programme"', document.contenu)
        self.assertIn('<td>A</td>', document.contenu)
        self.assertIn('<td>–</td>', document.contenu)
        self.assertNotIn('{{', document.contenu)
        texte = texte_pdf(bytes(document.fichier))
        for attendu in ('A. Rédiger une user story', 'B. Prioriser le backlog', 'Introduction', 'Rôles',
                        'User stories', 'Exercices', '2 séquence(s) · 7 h au total'):
            self.assertIn(attendu, texte)

    def test_ca4_modele_personnalise_inchange(self):
        # Le modèle du centre et celui de la formation gardent leur texte ; seul le modèle d'origine sert la version 2
        ModeleGenerique.objects.create(proprietaire=self.compte, type='PROGRAMME', contenu='<p>{{formation_programme}}</p>')
        self.assertEqual(self.generer().contenu, '<p>Introduction (2 heures); User stories (5 heures)</p>')
        ModeleFormation.objects.create(formation=self.formation, type='PROGRAMME', contenu='<p>Perso</p>')
        MIGRATION.charger(apps, None)
        self.assertEqual(ModeleGenerique.objects.get(type='PROGRAMME').contenu, '<p>{{formation_programme}}</p>')
        self.assertEqual(ModeleFormation.objects.get(type='PROGRAMME').contenu, '<p>Perso</p>')


class MigrationProgrammeTests(TestCase):
    def test_rejouable_sans_doublon(self):
        avant = list(Variable.objects.order_by('code').values_list('code', 'ordre'))
        MIGRATION.charger(apps, None)
        MIGRATION.charger(apps, None)
        self.assertEqual(list(Variable.objects.order_by('code').values_list('code', 'ordre')), avant)
        self.assertEqual(ModeleOrigine.objects.filter(type='PROGRAMME').count(), 1)

    def test_retour_remet_la_version_1_et_retire_les_variables(self):
        document = DocumentGenere.objects.count()
        MIGRATION.retirer(apps, None)
        origine = ModeleOrigine.objects.get(type='PROGRAMME')
        self.assertEqual((origine.version, origine.contenu), (1, V1['contenu_html']))
        self.assertFalse(Variable.objects.filter(code__in=NOUVELLES).exists())
        MIGRATION.charger(apps, None)
        origine.refresh_from_db()
        self.assertEqual(origine.version, 2)
        self.assertEqual(DocumentGenere.objects.count(), document)
        # À la fin de la catégorie Formation
        formation = list(Variable.objects.filter(categorie='Formation').order_by('ordre').values_list('code', flat=True))
        self.assertEqual(formation[-2:], NOUVELLES)
