"""Bibliothèque « Créer un document » pour une formation (RG-M30 à RG-M35) : POST /formations/<id>/documents/,
GET/PUT /formations/<id>/documents/<n°>/, dossier de la formation et envoi depuis la session."""

import json
from datetime import date, datetime
from unittest import mock

from django.test import TestCase

from quali_formation.envois import PARIS
from quali_formation.models import (
    Apprenant,
    Formation,
    Formulaire,
    FormulaireOrigine,
    ModeleFormation,
    Session,
)
from quali_formation.test_formulaires import question, question_notee
from quali_formation.tests import connecter, connecter_existant

SIGNATURE = {'signataires': ['apprenant', 'organisme'], 'ordre': 'libre', 'verification': 'email',
             'expiration_jours': 14, 'relance_jours': 3}
CONTENU = '<h1>Règlement intérieur</h1><p>Bonjour {{apprenant_prenom}}</p>'


def questionnaire():
    return {'introduction': '', 'sections': [{'titre': 'Partie 1', 'questions': [question()]}]}


class CreerDocumentFormationTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.numero = 0
        self.excel = self.formation('Excel intermédiaire')

    def formation(self, intitule, statut=Formation.Statut.BROUILLON, proprietaire=None):
        self.numero += 1
        return Formation.objects.create(reference=f'F-{self.numero}', intitule=intitule, statut=statut,
                                        proprietaire=proprietaire or self.compte)

    def creer(self, formation=None, **corps):
        donnees = {'type': 'DOCUMENT', 'depart': 'ZERO', 'nom': 'Règlement intérieur', 'contenu': CONTENU, **corps}
        return self.client.post(f'/formations/{(formation or self.excel).pk}/documents/', data=json.dumps(donnees),
                                content_type='application/json')

    def refus(self, reponse, statut=400):
        self.assertEqual(reponse.status_code, statut, reponse.content)
        return reponse.json()['code'], reponse.json()['detail']

    def dossier(self, formation=None):
        return self.client.get(f'/formations/{(formation or self.excel).pk}/modeles/').json()['modeles']

    # ---- Création à partir de zéro ----

    def test_rg_m31_document_a_partir_de_zero_cree_dans_le_dossier_de_la_formation(self):
        reponse = self.creer()
        self.assertEqual(reponse.status_code, 201)
        corps = reponse.json()
        self.assertEqual((corps['origine'], corps['type'], corps['nom'], corps['signature']),
                         ('CREE', None, 'Règlement intérieur', None))
        self.assertEqual([m['nom'] for m in self.dossier()], ['Règlement intérieur'])
        # RG-M01 : la formation apparaît dans la Bibliothèque
        self.assertEqual(self.client.get('/bibliotheque/').json()['formations'],
                         [{'id': self.excel.pk, 'intitule': 'Excel intermédiaire', 'nombre_documents': 1}])

    def test_rg_m32_ce_document_doit_etre_signe_garde_la_signature(self):
        corps = self.creer(signature=SIGNATURE).json()
        self.assertEqual(corps['signature'], SIGNATURE)
        self.assertEqual(self.dossier()[0]['signature'], SIGNATURE)

    def test_rg_m32_signature_invalide_refusee(self):
        code, _ = self.refus(self.creer(signature={**SIGNATURE, 'signataires': []}))
        self.assertEqual(code, 'SIGNATURE_SANS_SIGNATAIRE')
        self.assertFalse(ModeleFormation.objects.exists())

    def test_ca5_nom_obligatoire_rien_n_est_cree(self):
        for type_element, message in (('DOCUMENT', 'Donnez un nom au document.'),
                                      ('QUESTIONNAIRE', 'Donnez un nom au questionnaire.'),
                                      ('QUIZ', 'Donnez un nom au quiz.')):
            with self.subTest(type_element):
                self.assertEqual(self.refus(self.creer(type=type_element, nom='  ')), ('NOM_OBLIGATOIRE', message))
        self.assertEqual(self.refus(self.creer(nom='x' * 151))[0], 'NOM_TROP_LONG')
        self.assertFalse(ModeleFormation.objects.exists())
        self.assertFalse(Formulaire.objects.exists())

    def test_type_et_depart_inconnus_refuses(self):
        self.assertEqual(self.refus(self.creer(type='AUTRE'))[0], 'TYPE_INVALIDE')
        self.assertEqual(self.refus(self.creer(depart='AILLEURS'))[0], 'DEPART_INVALIDE')

    def test_contenu_illisible_refuse(self):
        self.assertEqual(self.refus(self.creer(contenu=None))[0], 'CONTENU_INVALIDE')

    def test_questionnaire_et_quiz_a_partir_de_zero_propres_a_la_formation(self):
        reponse = self.creer(type='QUESTIONNAIRE', nom='Avis à chaud', contenu=questionnaire())
        self.assertEqual(reponse.status_code, 201, reponse.content)
        quiz = self.creer(type='QUIZ', nom='Quiz de fin', contenu={
            'introduction': '', 'sections': [{'titre': 'Partie 1', 'questions': [question_notee()]}]})
        self.assertEqual(quiz.status_code, 201, quiz.content)
        self.assertEqual(quiz.json()['parametres']['seuil'], 70)  # RG57 : paramètres par défaut
        dossier = self.client.get(f'/formations/{self.excel.pk}/formulaires/').json()['formulaires']
        self.assertEqual([(f['nom'], f['type'], f['cree'], f['different']) for f in dossier],
                         [('Avis à chaud', 'QUESTIONNAIRE', True, False), ('Quiz de fin', 'QUIZ', True, False)])
        # Jamais dans la Bibliothèque
        self.assertEqual([f for f in self.client.get('/formulaires/?type=QUESTIONNAIRE').json()['formulaires']
                          if f['nom'] == 'Avis à chaud'], [])

    def test_questionnaire_cree_pour_la_formation_garde_son_titre_modifiable(self):
        identifiant = self.creer(type='QUESTIONNAIRE', nom='Avis', contenu=questionnaire()).json()['id']
        reponse = self.client.put(f'/formulaires/{identifiant}/', data=json.dumps({'nom': 'Avis à froid',
                                                                                    'contenu': questionnaire()}),
                                  content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['nom'], reponse.json()['cree']), (200, 'Avis à froid', True))

    def test_questionnaire_a_partir_de_zero_controle_comme_dans_la_bibliotheque(self):
        vide = {'introduction': '', 'sections': [{'titre': 'Partie 1', 'questions': []}]}
        self.assertEqual(self.refus(self.creer(type='QUESTIONNAIRE', nom='Avis', contenu=vide))[1],
                         'Ajoutez au moins une question.')

    # ---- Formation archivée, autre organisme ----

    def test_formation_archivee_refusee_400(self):
        archivee = self.formation('Ancienne', Formation.Statut.ARCHIVEE)
        self.assertEqual(self.refus(self.creer(archivee))[0], 'FORMATION_ARCHIVEE')
        self.assertEqual(self.refus(self.creer(archivee, depart='BIBLIOTHEQUE', modele='CONVOCATION'))[0],
                         'FORMATION_ARCHIVEE')
        self.assertFalse(ModeleFormation.objects.exists())

    def test_formation_d_un_autre_organisme_404_et_connexion_obligatoire(self):
        autre = self.formation('Autre centre', proprietaire=connecter(self.client, 'autre@organisme-b.fr'))
        connecter_existant(self.client, self.compte)
        self.assertEqual(self.creer(autre).status_code, 404)
        self.client.logout()
        self.assertEqual(self.creer().status_code, 401)

    # ---- À partir de la Bibliothèque (= « Dupliquer ») ----

    def test_rg_m30_a_partir_de_la_bibliotheque_document_type(self):
        reponse = self.creer(depart='BIBLIOTHEQUE', modele='CONVOCATION', nom='')
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual((reponse.json()['type'], reponse.json()['origine']), ('CONVOCATION', 'COPIE'))

    def test_a_partir_de_la_bibliotheque_modele_obligatoire_et_du_bon_type(self):
        self.assertEqual(self.refus(self.creer(depart='BIBLIOTHEQUE')), ('MODELE_OBLIGATOIRE', 'Choisissez un modèle.'))
        self.assertEqual(self.refus(self.creer(depart='BIBLIOTHEQUE', modele='INCONNU'))[0], 'MODELE_INVALIDE')
        origine = FormulaireOrigine.objects.filter(type='QUESTIONNAIRE').first()
        # Un questionnaire choisi comme quiz, ou un formulaire inconnu
        self.assertEqual(self.refus(self.creer(type='QUIZ', depart='BIBLIOTHEQUE',
                                               modele=f'origine-{origine.code}'))[0], 'MODELE_INVALIDE')
        self.assertEqual(self.refus(self.creer(type='QUESTIONNAIRE', depart='BIBLIOTHEQUE', modele='999'))[0],
                         'MODELE_INVALIDE')

    def test_a_partir_de_la_bibliotheque_409_si_la_formation_a_deja_sa_version(self):
        self.assertEqual(self.creer(depart='BIBLIOTHEQUE', modele='CONVOCATION').status_code, 201)
        code, _ = self.refus(self.creer(depart='BIBLIOTHEQUE', modele='CONVOCATION'), 409)
        self.assertEqual(code, 'MODELE_FORMATION_EXISTANT')
        origine = FormulaireOrigine.objects.filter(type='QUESTIONNAIRE').first()
        copie = {'type': 'QUESTIONNAIRE', 'depart': 'BIBLIOTHEQUE', 'modele': f'origine-{origine.code}',
                 'contenu': origine.contenu}
        self.assertEqual(self.creer(**copie).status_code, 201)
        self.assertEqual(self.refus(self.creer(**copie), 409)[0], 'COPIE_FORMATION_EXISTANTE')

    def test_plusieurs_documents_a_partir_de_zero_et_une_copie_dans_le_dossier(self):
        self.creer(depart='BIBLIOTHEQUE', modele='CONVOCATION')
        self.creer(nom='Livret d’accueil')
        self.creer(nom='Charte')
        self.assertEqual([(m['origine'], m['nom']) for m in self.dossier()],
                         [('COPIE', 'Convocation'), ('CREE', 'Livret d’accueil'), ('CREE', 'Charte')])

    # ---- Éditeur d'un document créé ----

    def test_ouvrir_enregistrer_et_telecharger_un_document_cree(self):
        identifiant = self.creer(signature=SIGNATURE).json()['id']
        url = f'/formations/{self.excel.pk}/documents/{identifiant}/'
        self.assertEqual(self.client.get(url).json()['nom'], 'Règlement intérieur')
        # Sans `signature` : celle déjà enregistrée est gardée
        corps = self.client.put(url, data=json.dumps({'contenu': '<p>Nouveau</p>'}), content_type='application/json')
        self.assertEqual((corps.json()['contenu'], corps.json()['signature']), ('<p>Nouveau</p>', SIGNATURE))
        retiree = self.client.put(url, data=json.dumps({'contenu': '<p>N</p>', 'signature': None,
                                                        'nom_fichier_importe': 'charte.docx'}),
                                  content_type='application/json').json()
        self.assertEqual((retiree['signature'], retiree['nom_fichier_importe']), (None, 'charte.docx'))
        mot = self.client.get(f'{url}export.docx')
        self.assertEqual(mot.status_code, 200)
        self.assertIn('.docx', mot['Content-Disposition'])

    def test_document_cree_introuvable_ailleurs(self):
        identifiant = self.creer().json()['id']
        copie = self.creer(depart='BIBLIOTHEQUE', modele='CONVOCATION').json()['id']
        management = self.formation('Management')
        for url in (f'/formations/{management.pk}/documents/{identifiant}/',
                    f'/formations/{self.excel.pk}/documents/{copie}/',
                    f'/formations/{self.excel.pk}/documents/999999/export.docx'):
            with self.subTest(url):
                self.assertEqual(self.client.get(url).status_code, 404)


class EnvoiDocumentCreeTests(TestCase):
    """RG-M35 : un document créé pour la formation s'envoie depuis l'onglet Documents de ses sessions."""

    def setUp(self):
        patch = mock.patch('quali_formation.envois.maintenant_paris', return_value=datetime(2026, 11, 28, 10, 0, tzinfo=PARIS))
        patch.start()
        self.addCleanup(patch.stop)
        self.compte = connecter(self.client)
        self.formation = Formation.objects.create(reference='F-1', intitule='Excel', proprietaire=self.compte)
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 3),
                                              date_fin=date(2026, 12, 5), lieu='Lyon')
        self.sophie = Apprenant.objects.create(organisme=self.compte.organisme, prenom='Sophie', nom='Leroy',
                                               email='sophie@exemple.fr')
        self.session.apprenants.set([self.sophie])
        self.charte = ModeleFormation.objects.create(formation=self.formation, origine='CREE', nom='Charte',
                                                     contenu='<p>Charte {{apprenant_prenom}}</p>')

    def envoyer(self, reference):
        donnees = {'elements': [{'type': 'DOCUMENT', 'reference': reference}],
                   'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
                   'date': '2026-12-02', 'heure': '09:00', 'mode': 'AUTOMATIQUE'}
        return self.client.post(f'/sessions/{self.session.pk}/envois/', donnees, content_type='application/json')

    def test_la_fiche_de_la_session_donne_sa_formation(self):
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/').json()['formation_id'], self.formation.pk)

    def test_envoyer_visualiser_et_telecharger_le_document_cree(self):
        reponse = self.envoyer(f'formation-{self.charte.pk}')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        envoi = reponse.json()['id']
        element = self.client.get(f'/sessions/{self.session.pk}/envois/{envoi}/elements/1/').json()
        self.assertEqual((element['nom'], element['contenu']), ('Charte', '<p>Charte {{apprenant_prenom}}</p>'))
        mot = self.client.get(f'/sessions/{self.session.pk}/envois/{envoi}/elements/1/export.docx')
        self.assertEqual(mot.status_code, 200)

    def test_document_d_une_autre_formation_refuse(self):
        autre = Formation.objects.create(reference='F-2', intitule='Autre', proprietaire=self.compte)
        ailleurs = ModeleFormation.objects.create(formation=autre, origine='CREE', nom='Ailleurs', contenu='<p>A</p>')
        for reference in (f'formation-{ailleurs.pk}', 'formation-abc', 'INCONNU'):
            with self.subTest(reference):
                self.assertEqual(self.envoyer(reference).json()['code'], 'ELEMENT_INTROUVABLE')

    def test_document_cree_supprime_ensuite_introuvable(self):
        envoi = self.envoyer(f'formation-{self.charte.pk}').json()['id']
        self.charte.delete()
        url = f'/sessions/{self.session.pk}/envois/{envoi}/elements/1/'
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.client.get(f'{url}export.docx').status_code, 404)
