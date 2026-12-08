"""SCRUM-271 (2/2) : feuille PDF et preuves (RG-E23 à RG-E25). Un test par critère d'acceptation (CA6 à CA9), puis le
rattrapage des feuilles clôturées sans PDF, l'emblème FSE+, les droits et les journaux. L'heure est simulée."""

import json
from pathlib import Path
from unittest import mock

from django.test import Client, TestCase

from quali_formation import emargement_pdf
from quali_formation.documents_session import initiales_organisme
from quali_formation.emargement import cloturer_les_feuilles_dues
from quali_formation.emargement_pdf import produire, produire_les_manquants
from quali_formation.models import (
    Apprenant,
    FeuilleEmargement,
    ModeleFormation,
    Session,
    SignatureApprenant,
    TypeModele,
)
from quali_formation.test_cloture_emargement import ClotureBase
from quali_formation.test_documents_session import texte_pdf
from quali_formation.test_emargement import LUNDI, a
from quali_formation.tests import connecter


class PdfBase(ClotureBase):
    def url(self, quoi, feuille=None):
        return f'/sessions/{self.session.pk}/emargement/{(feuille or self.matin).pk}/{quoi}'

    def cloturer_matin(self):
        """Paul signe à 9 h 04 puis part à 11 h 30, Inès est absente ; clôture à 12 h 40."""
        self.signer_a(self.paul, 9, 4)
        self.depart(self.paul, '11:30')
        self.heure(a(LUNDI, 12, 40))
        self.assertEqual(self.cloturer().status_code, 200)
        self.matin.refresh_from_db()

    def texte(self, quoi='feuille.pdf'):
        reponse = self.client.get(self.url(quoi))
        self.assertEqual(reponse.status_code, 200, reponse.content[:200])
        return reponse, ' '.join(texte_pdf(reponse.content).split())


class CriteresTests(PdfBase):
    def test_ca6_le_pdf_contient_toutes_les_mentions(self):
        self.signer_a(self.ines, 10, 12)  # retard
        self.cloturer_matin()
        reponse, texte = self.texte()
        self.assertEqual(reponse['Content-Type'], 'application/pdf')
        self.assertIn('inline', reponse['Content-Disposition'])
        # Présentation de la proposition (Feuille-emargement-proposition.pdf) : initiales et centre, titre, tableau
        # des informations, tableau Apprenant · Présence · Signature, total, formateur, pied de page avec la page
        for mention in ('CC Cap Compétences', "FEUILLE D'ÉMARGEMENT Demi-journée du 07/12/2026 · Matin",
                        'Formation Excel intermédiaire', 'Date 07/12/2026 · Matin Horaires 9h00 – 12h30',
                        'Lieu En salle · Lyon, salle A Formateur Nadia Benali', 'SIRET', '11755555555',
                        'Apprenant Présence Signature', 'Paul Garnier Présent signé à 9 h 04 parti à 11 h 30',
                        'Inès Moreau Retard arrivé à 10 h 12',
                        'Présents : 2 · dont 1 en retard | Absents : 0 | Apprenants attendus : 2',
                        'Formateur Ouverture Signature Nadia Benali 9 h 00',
                        'Feuille produite par Quali-formation le ', 'conservées au moins 3 ans.', 'Page 1 / 1'):
            with self.subTest(mention=mention):
                self.assertIn(mention, texte)
        self.assertNotIn('Cofinancé', texte)

    def test_ca6_absent_sans_entreprise_ni_retire_et_formateur_remplacant(self):
        lea = self.apprenant_retire()
        self.matin.refresh_from_db()
        FeuilleEmargement.objects.filter(pk=self.matin.pk).update(formateur_remplacant=True)
        self.heure(a(LUNDI, 12, 40))
        self.cloturer()
        _, texte = self.texte()
        self.assertIn('Absent', texte)
        self.assertIn('Paul Garnier Absent Inès Moreau Absent', texte)
        self.assertIn('Présents : 0 | Absents : 2 | Apprenants attendus : 2', texte)
        self.assertNotIn(lea.nom, texte)
        self.assertIn('Remplaçant', texte)

    def apprenant_retire(self):
        lea = Apprenant.objects.create(organisme=self.org, prenom='Léa', nom='Roussel', email='lea@exemple.fr')
        self.session.apprenants.add(lea)
        self.client.post(self.url(f'apprenants/{lea.pk}/retirer'), '{}', content_type='application/json')
        return lea

    def test_ca6_le_pdf_utilise_le_modele_du_lancement_meme_s_il_a_change_ensuite(self):
        FeuilleEmargement.objects.filter(pk=self.matin.pk).update(
            modele_nom='Feuille maison', modele_contenu='<h1>FEUILLE MAISON DU LANCEMENT</h1><p>{{formation_intitule}}</p>'
                                                         '<div class="emtab"><p>{{emargement_tableau}}</p></div>'
                                                         '<p>Bas de page du lancement</p>')
        ModeleFormation.objects.create(formation=self.formation, type=TypeModele.EMARGEMENT,
                                       contenu='<h1>NOUVEAU MODELE</h1><p>{{emargement_tableau}}</p>')
        self.cloturer_matin()
        _, texte = self.texte()
        self.assertIn('FEUILLE MAISON DU LANCEMENT', texte)
        self.assertIn('Bas de page du lancement', texte)
        self.assertNotIn('NOUVEAU MODELE', texte)
        self.assertLess(texte.index('Paul Garnier'), texte.index('Bas de page du lancement'))  # à la place du tableau

    def test_ca7_le_pdf_n_est_jamais_regenere_ni_modifie(self):
        self.cloturer_matin()
        premier = self.client.get(self.url('feuille.pdf')).content
        pdf_le = self.matin.pdf_le
        # Même si la session change ensuite : toujours le même fichier
        Session.objects.filter(pk=self.session.pk).update(cofinancee_fse=True, lieu='Ailleurs')
        self.assertEqual(produire(self.matin.pk), [])
        self.assertEqual(produire_les_manquants(), 0)
        self.assertEqual(self.client.get(self.url('feuille.pdf')).content, premier)
        self.matin.refresh_from_db()
        self.assertEqual(self.matin.pdf_le, pdf_le)

    def test_ca8_le_fichier_de_preuves_se_telecharge(self):
        self.signer_a(self.ines, 10, 12)
        self.cloturer_matin()
        reponse, texte = self.texte('preuves.pdf')
        self.assertIn('attachment', reponse['Content-Disposition'])
        self.assertIn('Preuves%20de%20signature', reponse['Content-Disposition'])
        for mention in ('PREUVES DE SIGNATURE', 'Paul Garnier', '07/12/2026 à 09:04:00', 'Lien personnel',
                        'iOS 17.2 · Safari', '203.0.113.9', 'Parti à 11 h 30', 'Inès Moreau', '07/12/2026 à 10:12:00',
                        'Formateur (ouverture)', 'Compte du gestionnaire', 'Absents (sans signature) : 0'):
            with self.subTest(mention=mention):
                self.assertIn(mention, texte)

    def test_ca9_la_fiche_apprenant_affiche_ses_presences(self):
        self.cloturer_matin()
        self.heure(a(LUNDI, 13, 0))
        self.feuille(periode='APRES_MIDI')  # à lancer : pas encore dans les présences
        reponse = self.client.get(f'/apprenants/{self.paul.pk}/presences')
        self.assertEqual(reponse.status_code, 200)
        presences = reponse.json()['presences']
        self.assertEqual([(p['date'], p['periode_libelle'], p['formation'], p['statut_libelle'], p['depart_libelle'])
                          for p in presences],
                         [('2026-12-07', 'Matin', 'Excel intermédiaire', 'Présent', 'Parti à 11 h 30')])
        self.heure(a(LUNDI, 17, 0))  # l'après-midi n'a jamais été ouvert
        ines = self.client.get(f'/apprenants/{self.ines.pk}/presences').json()['presences']
        self.assertEqual([p['statut_libelle'] for p in ines], ['Non émargée', 'Absent'])


class RattrapageEtDroitsTests(PdfBase):
    def test_feuilles_cloturees_avant_cette_version_recoivent_leur_pdf_une_seule_fois(self):
        with mock.patch.object(emargement_pdf, 'produire', return_value=[]):  # comme avant la PR 2/2 : pas de PDF
            self.cloturer_matin()
        self.assertIsNone(self.matin.pdf)
        # Le modèle a changé depuis le lancement : le PDF rattrapé utilise quand même celui du lancement
        FeuilleEmargement.objects.filter(pk=self.matin.pk).update(modele_contenu='<h1>MODELE DU LANCEMENT</h1>'
                                                                                 '<p>{{emargement_tableau}}</p>')
        ModeleFormation.objects.create(formation=self.formation, type=TypeModele.EMARGEMENT, contenu='<h1>APRES</h1>')
        self.assertEqual(produire_les_manquants(), 1)
        self.assertEqual(produire_les_manquants(), 0)
        self.matin.refresh_from_db()
        self.assertIn('MODELE DU LANCEMENT', texte_pdf(bytes(self.matin.pdf)))
        self.assertIsNotNone(self.matin.preuves)

    def test_pdf_produit_a_la_premiere_demande_si_la_production_a_echoue(self):
        with mock.patch.object(emargement_pdf, 'pdf_depuis_html', side_effect=emargement_pdf.PdfImpossible()):
            self.cloturer_matin()  # la clôture se fait quand même
        self.assertIsNotNone(self.matin.cloturee_le)
        self.assertIsNone(self.matin.pdf)
        self.assertEqual(self.client.get(self.url('feuille.pdf')).status_code, 200)
        self.matin.refresh_from_db()
        self.assertIsNotNone(self.matin.pdf)

    def test_cloture_automatique_produit_le_pdf(self):
        self.signer_a(self.paul, 9, 4)
        cloturer_les_feuilles_dues(a(LUNDI, 13, 0))
        self.matin.refresh_from_db()
        self.assertIsNotNone(self.matin.pdf)
        self.assertIn('automatiquement', texte_pdf(bytes(self.matin.preuves)))

    def test_embleme_fse_si_la_session_est_cofinancee(self):
        Session.objects.filter(pk=self.session.pk).update(cofinancee_fse=True)
        self.cloturer_matin()
        _, texte = self.texte()
        self.assertIn('Cofinancé par l’Union européenne', texte)

    def test_pas_de_pdf_avant_la_cloture_preuves_gestionnaire_seulement(self):
        self.assertEqual(self.client.get(self.url('feuille.pdf')).json()['code'], 'PAS_CLOTUREE')
        self.cloturer_matin()
        autre = Client()
        connecter(autre, email='autre@centre.fr')
        for quoi in ('feuille.pdf', 'preuves.pdf'):
            self.assertEqual(autre.get(self.url(quoi)).status_code, 404)
            self.assertEqual(Client().get(self.url(quoi)).status_code, 401)
        # Pas de route pour le formateur
        lien = self.chemin_formateur()
        self.assertEqual(Client().get(f'/emargement/formateur/{lien}/feuilles/{self.matin.pk}/preuves.pdf').status_code,
                         404)
        self.assertEqual(autre.get(f'/apprenants/{self.paul.pk}/presences').status_code, 404)

    def test_case_fse_sur_la_session_creation_et_modification(self):
        sessions = self.client.get('/sessions/').json()
        self.assertFalse(next(s for s in sessions if s['id'] == self.session.pk)['cofinancee_fse'])
        corps = {'formation': self.formation.pk, 'date_debut': '2026-12-07', 'date_fin': '2026-12-14', 'duree_heures': '42',
                 'modalite': 'PRESENTIEL', 'lieu': 'Lyon, salle A', 'nombre_places': 8, 'cofinancee_fse': True}
        self.assertEqual(self.client.put(f'/sessions/{self.session.pk}/', json.dumps(corps),
                                         content_type='application/json').status_code, 200)
        self.session.refresh_from_db()
        self.assertTrue(self.session.cofinancee_fse)

    def test_rien_de_personnel_dans_les_journaux(self):
        self.cloturer_matin()
        with self.assertLogs('quali_formation', level='DEBUG') as logs:
            self.client.get(self.url('preuves.pdf'))
            self.client.get(f'/apprenants/{self.paul.pk}/presences')
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        for secret in ('Garnier', '203.0.113.9', 'paul@exemple.fr'):
            self.assertNotIn(secret, journal)
        self.assertIn('Feuille d', journal)


class PreuvesEcranTests(PdfBase):
    """Onglet « Preuves » de la fenêtre de la feuille : les preuves à l'écran, adresse IP masquée (complète seulement
    dans le fichier téléchargé), gestionnaire seulement."""

    def test_preuves_a_l_ecran_formateur_puis_apprenants_ip_masquee(self):
        self.signer_a(self.ines, 10, 12)  # retard
        SignatureApprenant.objects.filter(apprenant=self.ines).update(adresse_ip='91.168.20.12', appareil='iOS 17 · Safari')
        self.cloturer_matin()
        corps = self.client.get(self.url('preuves')).json()
        self.assertEqual(corps['signatures'], 3)
        self.assertEqual([(ligne['signataire'], ligne['role'], ligne['heure']) for ligne in corps['lignes']],
                         [('Nadia Benali', 'Formateur · ouverture', '9 h 00'), ('Paul Garnier', 'Apprenant', '9 h 04'),
                          ('Inès Moreau', 'Apprenant · retard', '10 h 12')])
        ines = corps['lignes'][2]
        self.assertEqual((ines['date'], ines['mode'], ines['appareil'], ines['adresse_ip']),
                         ('07/12/2026', 'Lien personnel', 'iOS 17 · Safari', '91.168.•••.12'))
        self.assertEqual(corps['lignes'][0]['mode'], 'Écran formateur')
        # Complète dans le fichier téléchargé
        self.assertIn('91.168.20.12', ' '.join(texte_pdf(self.client.get(self.url('preuves.pdf')).content).split()))

    def test_masquer_ip(self):
        self.assertEqual(emargement_pdf.masquer_ip('80.12.3.45'), '80.12.•••.45')
        self.assertEqual(emargement_pdf.masquer_ip('2a01:cb00:1:2::7'), '2a01:•••:7')
        self.assertEqual(emargement_pdf.masquer_ip(None), '—')

    def test_preuves_a_l_ecran_apres_la_cloture_et_gestionnaire_seulement(self):
        self.assertEqual(self.client.get(self.url('preuves')).json()['code'], 'PAS_CLOTUREE')
        self.cloturer_matin()
        autre = Client()
        connecter(autre, email='autre@centre.fr')
        self.assertEqual(autre.get(self.url('preuves')).status_code, 404)
        self.assertEqual(Client().get(self.url('preuves')).status_code, 401)
        lien = self.chemin_formateur()
        self.assertEqual(Client().get(f'/emargement/formateur/{lien}/feuilles/{self.matin.pk}/preuves').status_code, 404)


class InitialesTests(TestCase):
    def test_initiales_du_centre_a_la_place_du_logo(self):
        self.assertEqual(initiales_organisme('NASSIBA BRAHIMI (ANASHOP)'), 'NB')
        self.assertEqual(initiales_organisme('Élan formation'), 'EF')
        self.assertEqual(initiales_organisme('Cap'), 'C')
        self.assertEqual(initiales_organisme('3D Conseil'), 'DC')
        self.assertEqual(initiales_organisme(''), '?')

    def test_mise_en_page_pdf_meme_apres_l_editeur_et_modele_personnalise_garde(self):
        reecrit = json.loads((Path(__file__).parent / 'donnees_tests' / 'modeles-origine-reecrits-par-l-editeur.json')
                             .read_text(encoding='utf-8'))['EMARGEMENT'].replace('{{org_initiales}}', 'NB')
        pdf = emargement_pdf.mise_en_page_pdf(reecrit)
        self.assertIn('<table class="entete-feuille"><tr><td class="initiales">NB</td><td class="centre"><strong>{{org_nom}}'
                      '</strong><br>{{org_adresse}}', pdf)
        self.assertIn('<td class="titre"><h1>FEUILLE D\'ÉMARGEMENT</h1><p>Demi-journée du {{demi_journee_date}}</p></td>', pdf)
        self.assertIn('<table class="infos" style="min-width: 100px;">', pdf)
        maison = '<h1>NOTRE FEUILLE</h1><table class="perso"><tr><td>x</td></tr></table>'
        self.assertEqual(emargement_pdf.mise_en_page_pdf(maison), maison)
