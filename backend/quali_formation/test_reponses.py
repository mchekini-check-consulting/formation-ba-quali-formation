"""SCRUM-204 « Répondre à un questionnaire reçu par e-mail » : GET / POST /reponses/<lien>/, sans connexion, et liens
personnels de l'onglet Documents (« Copier le lien »)."""

from django.core import signing

from quali_formation.models import (
    EnvoiDestinataire,
    EnvoiElement,
    Formation,
    Formulaire,
    FormulaireOrigine,
    ReponseQuestionnaire,
)
from quali_formation.reponses import SEL, ReponseService, _objectifs, lien_personnel
from quali_formation.services import ErreurMetier
from quali_formation.test_envois import EnvoisBase
from quali_formation.tests import connecter_existant

CONTENU = {
    'introduction': 'Merci d’avoir suivi « {{formation_intitule}} », {{apprenant_prenom}}. {{emargement_tableau}}',
    'sections': [
        {'titre': 'Avant', 'questions': [
            {'texte': 'Satisfaction', 'type': 'echelle_1_5', 'options': [], 'obligatoire': True},
            {'texte': 'Ancienneté', 'type': 'choix_unique', 'options': ['Moins d’1 an', 'Plus'], 'obligatoire': True},
            {'texte': 'Motifs', 'type': 'choix_multiple', 'options': ['A', 'B', 'C'], 'obligatoire': False},
        ]},
        {'titre': 'Après', 'questions': [
            {'texte': 'Recommanderiez-vous ?', 'type': 'oui_non_precision', 'options': ['Pourquoi ?'], 'obligatoire': True},
            {'texte': 'Note', 'type': 'note_0_10', 'options': [], 'obligatoire': False},
            {'texte': 'Objectifs', 'type': 'auto_evaluation_objectifs', 'options': ['1', '2', '3', '4'], 'obligatoire': True},
            {'texte': 'Âge', 'type': 'nombre', 'options': [], 'obligatoire': False},
            {'texte': 'Commentaire', 'type': 'texte_long', 'options': [], 'obligatoire': False},
            {'texte': 'Présent ?', 'type': 'oui_non', 'options': [], 'obligatoire': False},
        ]},
    ],
}
COMPLETES = {'0-0': 4, '0-1': 1, '0-2': [2, 0, 2], '1-0': {'reponse': 'OUI', 'precision': ' Très utile '},
             '1-1': 9, '1-2': [3, 2], '1-3': '42', '1-4': '  Bien  ', '1-5': {'reponse': 'NON'}}


class ReponsesBase(EnvoisBase):
    def setUp(self):
        super().setUp()
        formation = self.session.formation
        formation.valeurs = {'objectifs': '• Construire un tableau croisé\n• Automatiser un rapport'}
        formation.save()
        self.formulaire = Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE',
                                                    nom='Satisfaction maison', statut='CREE', contenu=CONTENU)
        reponse = self.envoi(elements=[{'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                                       {'type': 'QUESTIONNAIRE', 'reference': str(self.formulaire.pk)}])
        self.assertEqual(reponse.status_code, 201)
        self.element = EnvoiElement.objects.get(type='QUESTIONNAIRE')
        self.document = EnvoiElement.objects.get(type='DOCUMENT')
        self.destinataire = EnvoiDestinataire.objects.get(categorie='APPRENANT')
        self.client.logout()  # le destinataire n'a pas de compte

    def adresse(self, destinataire=None, element=None):
        return f'/reponses/{lien_personnel(destinataire or self.destinataire, element or self.element)}/'

    def repondre(self, reponses=COMPLETES, url=None):
        return self.client.post(url or self.adresse(), {'reponses': reponses}, content_type='application/json')


class AfficherTests(ReponsesBase):
    def test_ca1_lien_ouvre_le_questionnaire_sans_connexion(self):
        reponse = self.client.get(self.adresse())
        self.assertEqual(reponse.status_code, 200)
        d = reponse.json()
        self.assertEqual((d['organisme'], d['formation'], d['date_debut'], d['date_fin'], d['deja_repondu']),
                         ('Cap Compétences', 'Excel avancé', '2026-12-03', '2026-12-05', False))
        q = d['questionnaire']
        self.assertEqual(q['nom'], 'Satisfaction maison')
        # Variables remplacées pour ce destinataire ; tableau d'émargement (HTML) retiré
        self.assertEqual(q['introduction'], 'Merci d’avoir suivi « Excel avancé », Sophie. ')
        self.assertEqual([len(p['questions']) for p in q['sections']], [3, 6])
        self.assertEqual(q['sections'][1]['questions'][2]['objectifs'],
                         ['Construire un tableau croisé', 'Automatiser un rapport'])

    def test_version_de_la_formation_d_abord(self):
        Formulaire.objects.create(organisme=self.compte.organisme, type='QUESTIONNAIRE', nom='Copie formation',
                                  statut='CREE', formation=self.session.formation, source=self.formulaire,
                                  contenu={'introduction': '', 'sections': []})
        self.assertEqual(self.client.get(self.adresse()).json()['questionnaire']['nom'], 'Copie formation')

    def test_questionnaire_d_origine(self):
        origine = FormulaireOrigine.objects.get(code='SATISFACTION_CHAUD')
        self.element.reference = f'origine-{origine.code}'
        self.element.save()
        d = self.client.get(self.adresse()).json()
        self.assertEqual(d['questionnaire']['nom'], origine.nom)
        self.assertNotIn('{{', d['questionnaire']['introduction'])

    def test_ca5_lien_modifie_ou_inconnu(self):
        lien = lien_personnel(self.destinataire, self.element)
        for code in (lien[:-1] + ('A' if lien[-1] != 'A' else 'B'), 'inconnu', signing.dumps([999, 999], salt=SEL),
                     signing.dumps('pas une liste', salt=SEL), signing.dumps([self.destinataire.pk, self.element.pk])):
            with self.subTest(code=code):
                reponse = self.client.get(f'/reponses/{code}/')
                self.assertEqual(reponse.status_code, 404)
                self.assertEqual(reponse.json(), {'code': 'LIEN_INVALIDE', 'detail': 'Ce lien n’est pas valide.'})

    def test_ca5_lien_d_un_document_ou_d_un_autre_envoi(self):
        self.assertEqual(self.client.get(self.adresse(element=self.document)).status_code, 404)
        autre = EnvoiDestinataire.objects.create(envoi=self.envoi_autre(), categorie='APPRENANT', nom='X', email='x@x.fr')
        self.assertEqual(self.client.get(self.adresse(destinataire=autre)).status_code, 404)

    def envoi_autre(self):
        envoi = self.element.envoi
        envoi.pk = None
        envoi.save()
        return envoi

    def test_ca5_questionnaire_supprime_de_la_bibliotheque(self):
        self.formulaire.delete()
        self.assertEqual(self.client.get(self.adresse()).status_code, 404)

    def test_ca5_envoi_supprime(self):
        url = self.adresse()
        self.element.envoi.delete()
        self.assertEqual(self.client.get(url).status_code, 404)


class RepondreTests(ReponsesBase):
    def test_ca2_reponses_completes_enregistrees_avec_le_questionnaire_affiche(self):
        reponse = self.repondre()
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual(reponse.json()['message'], 'Merci, vos réponses ont bien été enregistrées.')
        enregistree = ReponseQuestionnaire.objects.get()
        self.assertEqual((enregistree.envoi_id, enregistree.destinataire_id, enregistree.element_id),
                         (self.element.envoi_id, self.destinataire.pk, self.element.pk))
        self.assertEqual(enregistree.reponses, {
            '0-0': 4, '0-1': 1, '0-2': [0, 2], '1-0': {'reponse': 'OUI', 'precision': 'Très utile'}, '1-1': 9,
            '1-2': [3, 2], '1-3': '42', '1-4': 'Bien', '1-5': {'reponse': 'NON'}})
        self.assertEqual(enregistree.questionnaire['nom'], 'Satisfaction maison')
        # Le questionnaire enregistré ne change pas si le modèle est modifié ensuite
        self.formulaire.contenu = {'introduction': 'Nouveau', 'sections': []}
        self.formulaire.save()
        self.assertEqual(ReponseQuestionnaire.objects.get().questionnaire['introduction'],
                         'Merci d’avoir suivi « Excel avancé », Sophie. ')

    def test_ca3_question_obligatoire_vide_rien_n_est_enregistre(self):
        reponses = {**COMPLETES, '0-0': None, '1-0': {'reponse': None}, '1-2': [3, None]}
        reponse = self.repondre(reponses)
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(reponse.json()['code'], 'QUESTIONS_OBLIGATOIRES')
        self.assertEqual(reponse.json()['questions'], ['0-0', '1-0', '1-2'])
        self.assertFalse(ReponseQuestionnaire.objects.exists())
        self.assertEqual(self.repondre('pas un objet').json()['questions'], ['0-0', '0-1', '1-0', '1-2'])

    def test_facultatives_vides_acceptees(self):
        reponses = {k: v for k, v in COMPLETES.items() if k in ('0-0', '0-1', '1-0', '1-2')}
        self.assertEqual(self.repondre(reponses).status_code, 201)

    def test_reponses_invalides(self):
        for cle, valeur in (('0-0', 6), ('0-0', True), ('0-1', 5), ('0-2', [7]), ('0-2', 'A'), ('1-0', {'reponse': 'PEUT-ETRE'}),
                            ('1-2', [1]), ('1-2', [1, 9]), ('1-3', 'beaucoup'), ('1-4', 12), ('1-1', 11)):
            with self.subTest(cle=cle, valeur=valeur):
                reponse = self.repondre({**COMPLETES, cle: valeur})
                self.assertEqual(reponse.status_code, 400)
                self.assertEqual(reponse.json()['code'], 'REPONSE_INVALIDE')
        self.assertFalse(ReponseQuestionnaire.objects.exists())

    def test_ca4_lien_rouvert_apres_reponse(self):
        self.repondre()
        d = self.client.get(self.adresse()).json()
        self.assertTrue(d['deja_repondu'])
        self.assertRegex(d['message'], r'^Vous avez déjà répondu à ce questionnaire le \d{2}/\d{2}/\d{4}\.$')
        self.assertNotIn('questionnaire', d)
        self.assertEqual(d['nom'], 'Satisfaction maison')
        reponse = self.repondre({**COMPLETES, '0-0': 1})
        self.assertEqual(reponse.status_code, 409)
        self.assertEqual(reponse.json()['code'], 'DEJA_REPONDU')
        self.assertEqual(ReponseQuestionnaire.objects.get().reponses['0-0'], 4)

    def test_une_reponse_par_destinataire(self):
        formateur = EnvoiDestinataire.objects.get(categorie='FORMATEUR')
        self.assertEqual(self.repondre().status_code, 201)
        self.assertEqual(self.repondre(url=self.adresse(destinataire=formateur)).status_code, 201)
        self.assertEqual(ReponseQuestionnaire.objects.count(), 2)

    def test_ca5_lien_invalide(self):
        self.assertEqual(self.repondre(url='/reponses/faux/').status_code, 404)

    def test_corps_qui_n_est_pas_un_objet(self):
        reponse = self.client.post(self.adresse(), ['x'], content_type='application/json')
        self.assertEqual(reponse.json()['code'], 'QUESTIONS_OBLIGATOIRES')


class LiensDocumentsTests(ReponsesBase):
    def test_copier_le_lien_un_lien_par_destinataire(self):
        connecter_existant(self.client, self.compte)
        self.repondre()
        numero = list(self.element.envoi.elements.all()).index(self.element) + 1
        d = self.client.get(f'/sessions/{self.session.pk}/envois/{self.element.envoi_id}/elements/{numero}/').json()
        self.assertEqual([(l['destinataire'], l['repondu']) for l in d['liens']],
                         [('Sophie Leroy', True), ('Nadia Haddad', False), ('Atelier Leroy', False)])
        self.assertEqual(self.client.get(f"/reponses/{d['liens'][1]['lien']}/").json()['deja_repondu'], False)


class ReglesTests(ReponsesBase):
    def test_objectifs_par_defaut_et_html(self):
        formation = Formation(valeurs={'objectifs': '<ul><li>Lire</li><li>Écrire</li></ul>'})
        self.assertEqual(_objectifs(formation), ['Lire', 'Écrire'])
        self.assertEqual(_objectifs(Formation(valeurs={})), ['Objectifs de la formation'])

    def test_valeur_oui_non_simple(self):
        question = {'type': 'oui_non'}
        self.assertEqual(ReponseService._valeur(question, {'reponse': 'OUI', 'precision': 'x'}), {'reponse': 'OUI'})
        with self.assertRaises(ErreurMetier):
            ReponseService._valeur({'type': 'auto_evaluation_objectifs', 'objectifs': ['a']}, [1, 2])
