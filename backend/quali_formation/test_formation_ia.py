"""SCRUM-308 « Remplir une nouvelle formation avec l'IA » : POST /formations/ia/proposition/ (document PDF, DOCX, PPTX
ou quelques phrases), règles appliquées après la réponse de l'IA, réponses déjà saisies conservées, contrôles, droits,
rien d'enregistré, journal sans texte. Aucun appel réseau : FournisseurFaux du service IA (SCRUM-307)."""

import io
import json
import zipfile
from unittest import mock

import docx
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from reportlab.pdfgen import canvas

from quali_formation import formation_ia
from quali_formation.ia import fournisseurs
from quali_formation.ia.erreurs import MESSAGE_INDISPONIBLE, IaIndisponible
from quali_formation.ia.fournisseurs import FournisseurFaux
from quali_formation.models import Apprenant, Formation, Organisme, Utilisateur
from quali_formation.tests import connecter

URL = '/formations/ia/proposition/'
PROGRAMME = ('Excel intermédiaire - 14 heures en présentiel. Public : salariés. Jour 1 : RECHERCHEX, SI. '
             'Jour 2 : tableaux croisés dynamiques et graphiques. Contact : Paul Martin.')
REPONSE = {
    'intitule': 'Excel – niveau intermédiaire', 'duree_heures': 14, 'modalite': 'PRESENTIEL',
    'objectifs': ['Utiliser les fonctions RECHERCHEX et SI imbriquées', 'Créer un tableau croisé dynamique'],
    'valeurs': {
        'public': ['Salariés', 'Extraterrestres'], 'besoin': 'Gagner du temps sur les tableaux', 'prerequis': 'Bases d’Excel',
        'methodes': ['Exposés', 'Ateliers'], 'materiel': ['Salle équipée'], 'supports': ['Support de cours'],
        'formateurs': ['Nadia Haddad — formatrice bureautique'], 'assistance_dist': 'support@centre.fr',
        'acces': ['Inscription par le centre'], 'delai': '15 jours avant la session', 'lieu': 'Lyon',
        'contact': '[personne] — 04 00 00 00 00',
        'tarif': '840', 'unite': 'Par apprenant', 'taxe': 'HT', 'financements': ['CPF'],
        'ref_handicap': 'Inventé par l’IA', 'amenagements': ['Rythme aménagé'], 'locaux': 'Locaux accessibles PMR',
        'positionnement': ['Test de niveau'], 'eval_pendant': ['Exercices'], 'evaluation': ['QCM'],
        'criteres': '70 % de bonnes réponses', 'reconnaissance': 'RNCP', 'document': 'Certificat de réalisation',
        'satisfaction': ['À chaud (fin de formation)', 'Sur un nuage'],
        'resultats_mesures': '4,8 / 5', 'resultats_plan': 'Questionnaire',
    },
    'sources': {'intitule': 'DOCUMENT', 'duree_heures': 'DOCUMENT', 'objectifs': 'IA', 'public': 'DOCUMENT',
                'delai': 'FORMATIONS', 'satisfaction': 'FORMATIONS', 'ref_handicap': 'DOCUMENT'},
}
NEUF_BLOCS = ['public', 'objectifs', 'methodes', 'acces', 'handicap', 'positionnement', 'evaluation', 'suivi', 'satisfaction']


def pdf(texte=PROGRAMME):
    sortie = io.BytesIO()
    page = canvas.Canvas(sortie)
    for i, ligne in enumerate(texte.split('. ')):
        page.drawString(40, 800 - 20 * i, ligne)
    page.save()
    return sortie.getvalue()


def docx_(texte=PROGRAMME):
    document, sortie = docx.Document(), io.BytesIO()
    document.add_paragraph(texte)
    document.add_table(rows=1, cols=1).rows[0].cells[0].text = 'Durée : 14 heures'
    document.save(sortie)
    return sortie.getvalue()


def pptx(*diapositives):
    sortie = io.BytesIO()
    with zipfile.ZipFile(sortie, 'w') as archive:
        for i, texte in enumerate(diapositives, start=1):
            archive.writestr(f'ppt/slides/slide{i}.xml', f'<p:sld><a:t>{texte}</a:t><a:t>&amp; suite</a:t></p:sld>')
        archive.writestr('ppt/presentation.xml', '<p/>')
    return sortie.getvalue()


class FormationIaTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme
        Organisme.objects.filter(pk=self.organisme.pk).update(referent_handicap='Sophie Martin')
        Apprenant.objects.create(prenom='Paul', nom='Martin', email='p@exemple.fr', organisme=self.organisme)
        self.faux = FournisseurFaux(json.loads(json.dumps(REPONSE)))
        patch = mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=self.faux)
        patch.start()
        self.addCleanup(patch.stop)

    def envoyer(self, fichier=None, nom='programme-excel.pdf', **donnees):
        if fichier is not None:
            donnees['fichier'] = SimpleUploadedFile(nom, fichier)
        return self.client.post(URL, donnees)

    def erreur(self, reponse):
        self.assertEqual(reponse.status_code, 400, reponse.content)
        return reponse.json()['erreurs'][0]['message']

    def test_critere_1_pdf_intitule_duree_et_9_blocs_proposes_rien_d_enregistre(self):
        avant = Formation.objects.count()
        reponse = self.envoyer(pdf())
        self.assertEqual(reponse.status_code, 200, reponse.content)
        p = reponse.json()
        self.assertEqual((p['intitule'], p['duree_heures'], p['modalite'], p['nom_source']),
                         ('Excel – niveau intermédiaire', 14, 'PRESENTIEL', 'programme-excel.pdf'))
        self.assertEqual(p['blocs_proposes'], NEUF_BLOCS)
        self.assertEqual(p['objectifs'], REPONSE['objectifs'])
        self.assertEqual({k: p['sources'][k] for k in ('intitule', 'duree_heures', 'objectifs', 'public', 'besoin')},
                         {'intitule': 'PDF', 'duree_heures': 'PDF', 'objectifs': 'IA', 'public': 'PDF', 'besoin': 'IA'})
        self.assertEqual(Formation.objects.count(), avant)
        # Le texte du PDF est envoyé à l'IA, anonymisé, avec le catalogue des blocs
        appel = self.faux.appels[0]
        self.assertIn('RECHERCHEX', appel['contenu'])
        self.assertIn('[personne]', appel['contenu'])
        self.assertNotIn('Paul Martin', appel['contenu'])
        self.assertIn('- positionnement : liste parmi', appel['consignes'])
        self.assertEqual(appel['delai'], 60)

    def test_critere_2_jamais_formateurs_tarif_financements_resultats(self):
        valeurs = self.envoyer(pdf()).json()['valeurs']
        for cle in ('formateurs', 'assistance_dist', 'tarif', 'unite', 'taxe', 'financements', 'resultats_mesures',
                    'resultats_plan'):
            self.assertNotIn(cle, valeurs)

    def test_options_inconnues_retirees_et_regles_du_logiciel(self):
        p = self.envoyer(pdf()).json()
        valeurs = p['valeurs']
        self.assertEqual(valeurs['public'], ['Salariés'])
        self.assertEqual(valeurs['satisfaction'], ['À chaud (fin de formation)'])
        # RG6 : questionnaire de positionnement ; suivi : attestation et action de formation
        self.assertEqual(valeurs['positionnement'], ['Questionnaire de positionnement', 'Test de niveau'])
        self.assertEqual({k: valeurs[k] for k in ('reconnaissance', 'nature_action', 'document')},
                         {'reconnaissance': 'ATTESTATION', 'nature_action': 'Action de formation',
                          'document': 'Certificat de réalisation'})
        # Un nom retiré avant l'envoi (« [personne] ») ne remplit pas le champ
        self.assertNotIn('contact', valeurs)
        # Habitudes : « Repris de vos formations » seulement s'il y en a
        self.assertEqual((p['sources']['delai'], p['sources']['satisfaction']), ('IA', 'IA'))

    def test_critere_3_referent_handicap_des_parametres(self):
        p = self.envoyer(pdf()).json()
        self.assertEqual((p['valeurs']['ref_handicap'], p['sources']['ref_handicap']), ('Sophie Martin', 'PARAMETRES'))
        Organisme.objects.filter(pk=self.organisme.pk).update(referent_handicap='')
        self.assertNotIn('ref_handicap', self.envoyer(pdf()).json()['valeurs'])

    def test_habitudes_des_3_dernieres_formations_validees_du_proprietaire(self):
        for i, statut in enumerate(('VALIDEE', 'VALIDEE', 'BROUILLON', 'VALIDEE', 'VALIDEE')):
            Formation.objects.create(reference=f'F-{i}', intitule=f'F{i}', proprietaire=self.compte, statut=statut,
                                     valeurs={'delai': f'{i} jours', 'contact': 'Paul Martin', 'tarif': '900'})
        autre = Utilisateur.objects.create(email='autre@centre.fr', mot_de_passe='x', cgu_acceptees_le='2026-01-01T00:00Z')
        Formation.objects.create(reference='F-X', intitule='FX', proprietaire=autre, statut='VALIDEE', valeurs={'delai': 'X jours'})
        p = self.envoyer(pdf()).json()
        contenu = self.faux.appels[0]['contenu']
        self.assertIn('[{"delai": "4 jours"}, {"delai": "3 jours"}, {"delai": "1 jours"}]', contenu)
        self.assertNotIn('X jours', contenu)
        self.assertNotIn('900', contenu)
        self.assertEqual(p['sources']['delai'], 'FORMATIONS')
        self.assertEqual(p['sources']['satisfaction'], 'IA')  # aucune habitude de satisfaction

    def test_critere_5_reponses_deja_saisies_conservees(self):
        valeurs = {'nature_action': 'Action de formation', 'methodes': ['Classe inversée'], 'objectifs': []}
        p = self.envoyer(pdf(), intitule='Mon titre', duree_heures='', modalite='DISTANCIEL',
                         valeurs=json.dumps(valeurs), objectifs=json.dumps(['Animer une réunion'])).json()
        self.assertEqual((p['intitule'], p['duree_heures'], p['modalite']), (None, 14, None))
        self.assertNotIn('intitule', p['sources'])
        self.assertEqual(p['objectifs'], [])
        self.assertNotIn('methodes', p['valeurs'])
        self.assertNotIn('materiel', p['valeurs'])
        # « Action de formation », cochée d'office, ne compte pas comme une réponse du gestionnaire
        self.assertEqual(p['blocs_proposes'], [b for b in NEUF_BLOCS if b not in ('objectifs', 'methodes')])

    def test_docx_pptx_et_quelques_phrases(self):
        self.assertEqual(self.envoyer(docx_(), nom='programme.DOCX').status_code, 200)
        self.assertIn('Durée : 14 heures', self.faux.appels[-1]['contenu'])
        self.assertEqual(self.envoyer(pptx('Diapo 1 Excel', 'Diapo 2 graphiques'), nom='cours.pptx').status_code, 200)
        self.assertIn('Diapo 1 Excel & suite\nDiapo 2 graphiques & suite', self.faux.appels[-1]['contenu'])
        p = self.envoyer(texte='Excel niveau intermédiaire, 14 h en présentiel, pour des salariés.').json()
        self.assertEqual(p['nom_source'], None)
        # Deux demandes : les blocs, puis le programme (SCRUM-310)
        self.assertIn('Description de la formation :', self.faux.appels[-2]['contenu'])

    def test_critere_4_controles_du_fichier_et_du_texte(self):
        self.assertEqual(self.erreur(self.envoyer(b'xlsx', nom='tableau.xlsx')), 'Format non pris en charge')
        trop_lourd = mock.patch.object(formation_ia, 'TAILLE_MAX', 10)
        with trop_lourd:
            self.assertEqual(self.erreur(self.envoyer(pdf())), 'Fichier trop lourd (10 Mo maximum)')
        self.assertEqual(self.erreur(self.envoyer(texte='Excel 14 h')), 'Décrivez un peu plus votre formation')
        self.assertEqual(self.erreur(self.envoyer(texte='  ')), 'Ajoutez un document ou décrivez votre formation')
        self.assertEqual(self.erreur(self.envoyer(b'pas un pdf')), 'Le document n’a pas pu être lu')
        self.assertEqual(self.erreur(self.envoyer(pdf(' '))), 'Le document ne contient pas de texte lisible')
        self.assertEqual(self.faux.appels, [])

    def test_fichier_de_11_mo_refuse_sans_etre_lu(self):
        reponse = self.envoyer(b'0' * (11 * 1024 * 1024))
        self.assertEqual(self.erreur(reponse), 'Fichier trop lourd (10 Mo maximum)')
        self.assertEqual(reponse.json()['champ'], 'fichier')

    def test_ia_indisponible_503(self):
        self.faux.erreur = IaIndisponible('DELAI')
        reponse = self.envoyer(pdf())
        self.assertEqual((reponse.status_code, reponse.json()), (503, {'code': 'IA_INDISPONIBLE', 'detail': MESSAGE_INDISPONIBLE}))
        self.faux.erreur, self.faux.reponse = None, {'intitule': 3}
        self.assertEqual(self.envoyer(pdf()).status_code, 503)

    def test_reponse_de_l_ia_maladroite(self):
        self.faux.reponse = {'intitule': '', 'duree_heures': 'quatorze', 'modalite': 'SUR LA LUNE', 'objectifs': [' '],
                             'valeurs': {'besoin': True, 'locaux': 12}, 'sources': {}}
        p = self.envoyer(pdf()).json()
        self.assertEqual((p['intitule'], p['duree_heures'], p['modalite'], p['objectifs']), (None, None, None, []))
        self.assertEqual(p['valeurs']['locaux'], '12')
        self.assertNotIn('besoin', p['valeurs'])
        self.assertEqual(p['blocs_proposes'], ['handicap', 'positionnement', 'suivi'])

    def test_403_non_gestionnaire_et_401(self):
        Utilisateur.objects.filter(pk=self.compte.pk).update(role=Utilisateur.Role.UTILISATEUR)
        reponse = self.envoyer(pdf())
        self.assertEqual((reponse.status_code, reponse.json()['code']), (403, 'RESERVE_GESTIONNAIRE'))
        self.client.logout()
        self.assertEqual(self.envoyer(pdf()).status_code, 401)

    def test_journal_sans_texte_ni_nom_de_fichier(self):
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.envoyer(pdf(), nom='programme-secret-client.pdf')
        ligne = vars(next(r for r in logs.records if getattr(r, 'method', '') == 'proposer'))
        self.assertEqual({k: ligne[k] for k in ('resultat.type', 'resultat.extension', 'resultat.nb_blocs', 'utilisateur.id',
                                                'utilisateur.organisme_id')},
                         {'resultat.type': 'fichier', 'resultat.extension': 'pdf', 'resultat.nb_blocs': '9',
                          'utilisateur.id': str(self.compte.pk), 'utilisateur.organisme_id': str(self.organisme.pk)})
        self.assertIn('resultat.taille_ko', ligne)
        tout = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)
        for interdit in ('programme-secret-client', 'RECHERCHEX', 'Paul', 'Excel – niveau', 'Sophie'):
            self.assertNotIn(interdit, tout)
