"""SCRUM-313 « Page Agent IA : analyser les questionnaires et les réclamations » : questionnaires prêts et en cours
(RG1, RG2), compteur, analyse (note de satisfaction RG5, constats et actions contrôlés RG6, RG7), questionnaire analysé
puis de nouveau prêt (RG8), droits (RG9), IA indisponible, journal. Aucun appel réseau : FournisseurFaux (SCRUM-307)."""

import json
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from quali_formation import amelioration_ia
from quali_formation.amelioration_ia import mois_avant, niveau
from quali_formation.ia import fournisseurs
from quali_formation.ia.erreurs import MESSAGE_INDISPONIBLE, IaIndisponible
from quali_formation.ia.fournisseurs import FournisseurFaux
from quali_formation.models import (
    ActionAmelioration,
    AnalyseIA,
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    Formateur,
    Formation,
    QuestionnaireAnalyse,
    ReponseQuestionnaire,
    Session,
    Utilisateur,
)
from quali_formation.tests import connecter

AUJOURD_HUI = date(2026, 12, 29)
SATISFACTION = {'sections': [{'titre': 'Avis', 'questions': [
    {'texte': 'Satisfaction globale', 'type': 'echelle_1_5'}, {'texte': 'Commentaire', 'type': 'texte_long'}]}]}
RECLAMATION = {'sections': [{'titre': 'Réclamation', 'questions': [{'texte': 'Votre réclamation', 'type': 'texte_long'}]}]}
REPONSE_IA = {
    'constats': [
        {'couleur': 'POINT_FORT', 'texte': 'Les formateurs sont très appréciés', 'questionnaire': 1, 'nb_reponses': 11},
        {'couleur': 'A_AMELIORER', 'texte': 'Le jour 2 va trop vite', 'questionnaire': 1, 'nb_reponses': 5},
        {'couleur': 'DEMANDE_CLIENT', 'texte': 'Les entreprises souhaitent un bilan de présence', 'questionnaire': 3, 'nb_reponses': 2},
        {'couleur': 'RECLAMATION', 'texte': '1 réclamation : convocation reçue sans plan d’accès', 'questionnaire': 4, 'nb_reponses': 1},
        {'couleur': 'A_AMELIORER', 'texte': 'Un seul avis du formateur', 'questionnaire': 2, 'nb_reponses': 1},
        {'couleur': 'VIOLET', 'texte': 'Couleur inconnue', 'questionnaire': 1, 'nb_reponses': 5},
    ],
    'actions': [
        {'texte': 'Ajouter 30 min d’exercices pratiques le jour 2', 'origine': 'Rythme · 5 stagiaires', 'questionnaire': 1},
        {'texte': 'Joindre le plan d’accès à chaque convocation', 'origine': 'Réclamation', 'questionnaire': 4},
        {'texte': 'Envoyer les supports une semaine avant', 'origine': 'Supports', 'questionnaire': 1},
        {'texte': 'Action sans questionnaire', 'origine': '', 'questionnaire': 9},
    ],
}


class AgentIaBase(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='Management d’équipe', proprietaire=self.compte)
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 10), date_fin=date(2026, 12, 12))
        self.faux = FournisseurFaux(json.loads(json.dumps(REPONSE_IA)))
        for cible, valeur in ((fournisseurs, 'fournisseur_actif'), (timezone, 'localdate')):
            patch = mock.patch.object(cible, valeur, return_value=self.faux if valeur == 'fournisseur_actif' else AUJOURD_HUI)
            patch.start()
            self.addCleanup(patch.stop)

    def questionnaire(self, code, envoyes, notes=(), il_y_a=10, commentaires=(), contenu=SATISFACTION, recu_il_y_a=None):
        envoye_le = AUJOURD_HUI - timedelta(days=il_y_a)
        envoi = Envoi.objects.create(session=self.session, date_envoi=envoye_le, heure_envoi=time(9), mode='AUTOMATIQUE',
                                     statut='ENVOYE', date_envoi_reelle=timezone.make_aware(datetime.combine(envoye_le, time(9))))
        element = EnvoiElement.objects.create(envoi=envoi, type='QUESTIONNAIRE', reference=f'origine-{code}', nom=code)
        destinataires = [EnvoiDestinataire.objects.create(envoi=envoi, categorie='APPRENANT', nom=f'D{i}', email=f'd{i}@x.fr',
                                                          date_envoi=envoi.date_envoi_reelle, statut='ENVOYE') for i in range(envoyes)]
        valeurs = list(notes) or [None] * len(commentaires)
        for i, note in enumerate(valeurs):
            self.repondre(element, destinataires[i], note, commentaires[i] if i < len(commentaires) else '', contenu,
                          il_y_a if recu_il_y_a is None else recu_il_y_a)
        return element, destinataires

    def repondre(self, element, destinataire, note=None, commentaire='', contenu=SATISFACTION, il_y_a=10):
        reponses = {'0-1': commentaire} if note is not None else {'0-0': commentaire}
        if note is not None:
            reponses['0-0'] = note
        reponse = ReponseQuestionnaire.objects.create(envoi=element.envoi, destinataire=destinataire, element=element,
                                                      questionnaire=contenu, reponses=reponses)
        ReponseQuestionnaire.objects.filter(pk=reponse.pk).update(
            date_reception=timezone.make_aware(datetime.combine(AUJOURD_HUI - timedelta(days=il_y_a), time(12))))
        return reponse

    def scenario(self):
        """3 questionnaires terminés et 1 réclamation (critère 1)."""
        self.questionnaire('SATISFACTION_CHAUD', 12, [5] * 6 + [4] * 6, commentaires=['Formateur au top'] * 12)
        self.questionnaire('AVIS_FORMATEUR', 1, [3])
        self.questionnaire('AVIS_ENTREPRISE', 2, [2, 2], commentaires=['Un bilan de présence serait utile'] * 2)
        self.questionnaire('RECLAMATION', 1, commentaires=['Convocation reçue sans plan d’accès'], contenu=RECLAMATION)

    def page(self):
        return self.client.get('/agent-ia/').json()


class PretsTests(AgentIaBase):
    def test_critere_1_trois_questionnaires_termines_et_une_reclamation_prets(self):
        self.scenario()
        p = self.page()
        self.assertEqual([(q['type'], q['nb_reponses'], q['reclamation']) for q in p['prets']], [
            ('Satisfaction à chaud', 12, False), ('Avis du formateur', 1, False),
            ("Avis de l'entreprise cliente", 2, False), ('Formulaire de réclamation', 1, True)])
        self.assertEqual((p['compteur'], p['en_cours'], p['derniere_analyse'], p['actions_proposees']), (4, [], None, []))
        self.assertEqual(p['prets'][0]['session'], {'debut': '2026-12-10', 'fin': '2026-12-12'})
        self.assertEqual(p['prets'][3]['date_reception'], '2026-12-19')

    def test_critere_2_en_cours_avec_la_prochaine_relance_puis_pret(self):
        self.questionnaire('SATISFACTION_CHAUD', 9, [4] * 6, il_y_a=3)
        p = self.page()
        self.assertEqual(p['prets'], [])
        self.assertEqual(p['en_cours'], [{'formation': 'Management d’équipe', 'type': 'Satisfaction à chaud', 'recues': 6,
                                          'envoyees': 9, 'prochaine_relance': '2026-12-31'}])
        self.questionnaire('SATISFACTION_FROID', 9, [4] * 6, il_y_a=6)  # relances J+7 et J+14 pas encore passées
        self.assertEqual(self.page()['en_cours'][1]['prochaine_relance'], '2026-12-30')
        Envoi.objects.filter(date_envoi=AUJOURD_HUI - timedelta(days=3)).update(
            date_envoi=AUJOURD_HUI - timedelta(days=6), date_envoi_reelle=timezone.make_aware(datetime.combine(AUJOURD_HUI - timedelta(days=6), time(9))))
        self.assertEqual([q['type'] for q in self.page()['prets']], ['Satisfaction à chaud'])

    def test_quiz_autres_questionnaires_et_envois_non_partis_ignores(self):
        self.questionnaire('ANALYSE_POSITIONNEMENT', 2, [4, 4])
        element, _ = self.questionnaire('SATISFACTION_CHAUD', 2, [4, 4])
        Envoi.objects.filter(pk=element.envoi_id).update(statut='PROGRAMME')
        self.questionnaire('SATISFACTION_CHAUD', 3, [], il_y_a=30)  # relances passées, aucune réponse
        self.assertEqual((self.page()['prets'], self.page()['en_cours']), ([], []))


class AnalyseTests(AgentIaBase):
    def analyser(self):
        return self.client.post('/agent-ia/analyser/')

    def test_critere_3_analyse_enregistree_constats_controles_actions_proposees(self):
        self.scenario()
        avant = ActionAmelioration.objects.create(organisme=self.organisme, texte='Envoyer les supports une semaine avant',
                                                  statut='A_FAIRE')
        reponse = self.analyser()
        self.assertEqual(reponse.status_code, 200, reponse.content)
        p = reponse.json()
        analyse = p['derniere_analyse']
        self.assertEqual((analyse['date'], analyse['note'], analyse['niveau'], analyse['nb_reponses'], analyse['nb_reclamations']),
                         (timezone.localtime().date().isoformat(), 4.5, 'Très satisfaits', 15, 1))  # date réelle de l'analyse
        self.assertEqual(analyse['constats'], [
            {'couleur': 'POINT_FORT', 'texte': 'Les formateurs sont très appréciés', 'source': '11 stagiaires · Management d’équipe'},
            {'couleur': 'A_AMELIORER', 'texte': 'Le jour 2 va trop vite', 'source': '5 stagiaires · Management d’équipe'},
            {'couleur': 'DEMANDE_CLIENT', 'texte': 'Les entreprises souhaitent un bilan de présence', 'source': "Avis de l'entreprise"},
            {'couleur': 'RECLAMATION', 'texte': '1 réclamation : convocation reçue sans plan d’accès',
             'source': 'Formulaire de réclamation · Management d’équipe'}])
        # Actions : celle déjà dans le plan n'est pas proposée deux fois
        self.assertEqual([(a['texte'], a['formation']) for a in p['actions_proposees']], [
            ('Ajouter 30 min d’exercices pratiques le jour 2', 'Management d’équipe'),
            ('Joindre le plan d’accès à chaque convocation', 'Management d’équipe')])
        self.assertEqual(ActionAmelioration.objects.filter(statut='PROPOSEE').count(), 2)
        self.assertTrue(ActionAmelioration.objects.filter(pk=avant.pk, statut='A_FAIRE').exists())
        # RG8 : plus proposés ; compteur = actions à décider
        self.assertEqual((p['prets'], p['compteur']), ([], 2))
        self.assertEqual(QuestionnaireAnalyse.objects.count(), 4)
        # Ce qui est envoyé à l'IA : moyennes et textes, jamais de destinataire
        contenu = self.faux.appels[0]['contenu']
        self.assertIn('Q1 · Satisfaction à chaud · formation « Management d’équipe » · 12 réponses', contenu)
        self.assertIn('- Satisfaction globale : 4.5 / 5 (12 réponses)', contenu)
        self.assertIn('Actions déjà dans le plan :\n- Envoyer les supports une semaine avant', contenu)
        self.assertNotIn('d1@x.fr', contenu)
        self.assertNotIn('D1', contenu)

    def test_rg8_nouvelle_reponse_le_questionnaire_redevient_pret(self):
        element, destinataires = self.questionnaire('SATISFACTION_CHAUD', 4, [4, 5, 4])
        self.analyser()
        self.assertEqual(self.page()['prets'], [])
        self.repondre(element, destinataires[3], 5)
        self.assertEqual([q['nb_reponses'] for q in self.page()['prets']], [4])

    def test_critere_4_note_seulement_avec_la_satisfaction_a_chaud_evolution_3_mois(self):
        self.questionnaire('SATISFACTION_CHAUD', 2, [4, 5])
        self.questionnaire('AVIS_ENTREPRISE', 2, [1, 1])
        self.questionnaire('AVIS_FORMATEUR', 2, [1, 1])
        self.questionnaire('SATISFACTION_CHAUD', 2, [4, 4], recu_il_y_a=120)  # 3 mois d'avant
        analyse = self.analyser().json()['derniere_analyse']
        self.assertEqual((analyse['note'], analyse['niveau'], analyse['evolution']), (4.5, 'Très satisfaits', 0.5))
        self.assertEqual([niveau(Decimal('4.4')), niveau(Decimal('3.9')), niveau(None)], ['Satisfaits', 'À surveiller', None])
        self.assertEqual((mois_avant(date(2026, 5, 31), 3), mois_avant(date(2027, 1, 15), 3)), (date(2026, 2, 28), date(2026, 10, 15)))

    def test_sans_reponse_a_chaud_pas_de_note(self):
        self.questionnaire('AVIS_ENTREPRISE', 2, [4, 4])
        analyse = self.analyser().json()['derniere_analyse']
        self.assertEqual((analyse['note'], analyse['niveau'], analyse['evolution']), (None, None, None))

    def test_critere_5_aucun_nom_envoye_ni_dans_les_constats_et_actions(self):
        Formateur.objects.create(prenom='Claire', nom='Dubois', email='c@x.fr', organisme=self.organisme)
        self.questionnaire('SATISFACTION_CHAUD', 3, [5, 5, 4], commentaires=['Merci à Claire Dubois', 'Bien', 'Top'])
        self.faux.reponse = {'constats': [{'couleur': 'POINT_FORT', 'texte': 'Claire Dubois est appréciée', 'questionnaire': 1, 'nb_reponses': 3},
                                          {'couleur': 'POINT_FORT', 'texte': 'La formatrice est appréciée', 'questionnaire': 1, 'nb_reponses': 3}],
                             'actions': [{'texte': 'Remercier Dubois', 'origine': 'Merci', 'questionnaire': 1}]}
        p = self.analyser().json()
        envoye = self.faux.appels[0]['contenu']
        self.assertNotIn('Claire', envoye)
        self.assertNotIn('Dubois', envoye)
        self.assertEqual([c['texte'] for c in p['derniere_analyse']['constats']], ['La formatrice est appréciée'])
        self.assertEqual(p['actions_proposees'], [])

    def test_rg9_403_ia_indisponible_503_rien_enregistre_aucun_questionnaire_400(self):
        self.assertEqual(self.analyser().json()['detail'], 'Aucun questionnaire à analyser')
        self.scenario()
        self.faux.erreur = IaIndisponible('DELAI')
        reponse = self.analyser()
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (503, MESSAGE_INDISPONIBLE))
        self.assertEqual((AnalyseIA.objects.count(), ActionAmelioration.objects.count(), len(self.page()['prets'])), (0, 0, 4))
        Utilisateur.objects.filter(pk=self.compte.pk).update(role=Utilisateur.Role.UTILISATEUR)
        self.assertEqual((self.client.get('/agent-ia/').status_code, self.analyser().status_code), (403, 403))
        self.client.logout()
        self.assertEqual(self.client.get('/agent-ia/').status_code, 401)

    def test_journal_sans_contenu(self):
        self.scenario()
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.analyser()
        ligne = vars(next(r for r in logs.records if r.__dict__.get('class') == 'AmeliorationIaService'))
        self.assertEqual({k: ligne[k] for k in ('resultat.nb_questionnaires', 'resultat.nb_reponses', 'resultat.nb_constats',
                                                 'resultat.nb_actions')},
                         {'resultat.nb_questionnaires': '4', 'resultat.nb_reponses': '15', 'resultat.nb_constats': '4',
                          'resultat.nb_actions': '3'})
        tout = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)
        self.assertNotIn('plan d’accès', tout)
        self.assertNotIn('Formateur au top', tout)

    def test_constants_coherents(self):
        self.assertEqual(set(amelioration_ia.TYPES), {'SATISFACTION_CHAUD', 'SATISFACTION_FROID', 'AVIS_ENTREPRISE',
                                                      'AVIS_FORMATEUR', 'AVIS_FINANCEUR'})


class DecisionsTests(AgentIaBase):
    """SCRUM-314 « Accepter ou écarter les actions d'amélioration proposées par l'Agent IA »."""

    def setUp(self):
        super().setUp()
        self.scenario()
        self.client.post('/agent-ia/analyser/')
        self.action, self.autre, self.troisieme = ActionAmelioration.objects.filter(statut='PROPOSEE').order_by('id')
        self.collegue = Utilisateur.objects.create(email='lea@organisme.fr', mot_de_passe='x', prenom='Léa', nom='Martin',
                                                   cgu_acceptees_le=timezone.now(), organisme=self.organisme)

    def accepter(self, action=None, **donnees):
        donnees = {'responsable': self.collegue.pk, 'echeance': '2027-01-31', **donnees}
        return self.client.post(f'/agent-ia/actions/{(action or self.action).pk}/accepter/', donnees,
                                content_type='application/json')

    def ecarter(self, motif='Pas prioritaire pour le moment', action=None):
        return self.client.post(f'/agent-ia/actions/{(action or self.action).pk}/ecarter/', {'motif': motif},
                                content_type='application/json')

    def test_responsables_de_l_organisme(self):
        reponse = self.client.get('/agent-ia/responsables/').json()
        self.assertEqual([r['id'] for r in reponse], [self.compte.pk, self.collegue.pk])
        self.assertEqual(reponse[1]['nom'], 'Léa Martin')

    def test_accepter_ajoute_au_plan(self):
        compteur = self.page()['compteur']
        reponse = self.accepter()
        self.assertEqual(reponse.status_code, 200, reponse.content)
        p = reponse.json()
        self.action.refresh_from_db()
        self.assertEqual((self.action.statut, self.action.responsable, self.action.echeance, self.action.decide_par),
                         ('A_FAIRE', self.collegue, date(2027, 1, 31), self.compte))
        self.assertIsNotNone(self.action.date_decision)
        self.assertEqual(self.action.formation, self.formation)  # l'origine ne change pas
        self.assertEqual([a['id'] for a in p['actions_proposees']], [self.autre.pk, self.troisieme.pk])
        self.assertEqual((p['compteur'], p['plan']), (compteur - 1, {'en_cours': 1}))

    def test_accepter_controles(self):
        for donnees, message in (({'responsable': None}, 'Choisissez le responsable et la date'),
                                 ({'echeance': ''}, 'Choisissez le responsable et la date'),
                                 ({'echeance': '2026-12-28'}, 'La date doit être aujourd’hui ou plus tard')):
            reponse = self.accepter(**donnees)
            self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, message))
        ailleurs = Utilisateur.objects.create(email='x@ailleurs.fr', mot_de_passe='x', cgu_acceptees_le=timezone.now())
        self.assertEqual(self.accepter(responsable=ailleurs.pk).status_code, 400)
        self.assertEqual(self.accepter(echeance='demain').status_code, 400)
        self.assertEqual(self.accepter(echeance='2026-12-29').status_code, 200)  # aujourd'hui accepté

    def test_ecarter_avec_motif(self):
        for motif in ('', 'Trop cher'):
            reponse = self.ecarter(motif)
            self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, 'Choisissez un motif'))
        p = self.ecarter().json()
        self.action.refresh_from_db()
        self.assertEqual((self.action.statut, self.action.motif, self.action.decide_par), ('ECARTEE', 'Pas prioritaire pour le moment', self.compte))
        self.assertEqual([a['id'] for a in p['actions_proposees']], [self.autre.pk, self.troisieme.pk])
        self.assertEqual(p['plan'], {'en_cours': 0})

    def test_deja_decidee_409_autre_organisme_404_formateur_403(self):
        self.ecarter()
        for reponse in (self.accepter(), self.ecarter()):
            self.assertEqual((reponse.status_code, reponse.json()['detail']), (409, 'Cette action a déjà été décidée'))
        self.assertEqual(self.client.post('/agent-ia/actions/999999/accepter/', {}, content_type='application/json').status_code, 404)
        Utilisateur.objects.filter(pk=self.compte.pk).update(role=Utilisateur.Role.UTILISATEUR)
        self.assertEqual((self.accepter(self.autre).status_code, self.ecarter(action=self.autre).status_code,
                          self.client.get('/agent-ia/responsables/').status_code), (403, 403, 403))

    def test_nouvelle_analyse_ne_repropose_pas_une_action_acceptee_ou_ecartee(self):
        self.accepter()
        self.ecarter(action=self.autre)
        self.questionnaire('SATISFACTION_FROID', 2, [4, 4])
        self.faux.reponse = {'constats': [], 'actions': [
            {'texte': 'AJOUTER 30 min d’exercices  pratiques le jour 2', 'origine': '', 'questionnaire': 1},
            {'texte': 'Joindre le plan d’accès à chaque convocation', 'origine': '', 'questionnaire': 1},
            {'texte': 'Ajouter un quiz en fin de jour 1', 'origine': '', 'questionnaire': 1}]}
        p = self.client.post('/agent-ia/analyser/').json()
        self.assertEqual([a['texte'] for a in p['actions_proposees']], ['Envoyer les supports une semaine avant',  # proposée avant
                                                                      'Ajouter un quiz en fin de jour 1'])
        self.assertEqual(amelioration_ia._cle('Éviter  les ÉCARTS '), 'eviter les ecarts')

    def test_journal_une_ligne_par_decision_sans_nom(self):
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.accepter()
            self.ecarter(action=self.autre)
        lignes = [r for r in logs.records if r.__dict__.get('class') == 'AmeliorationIaService']
        self.assertEqual([r.__dict__['method'] for r in lignes], ['accepter', 'ecarter'])
        self.assertTrue(lignes[0].getMessage().startswith('ACCEPTER_ACTION'))
        self.assertEqual(lignes[1].__dict__['motif'], 'Pas prioritaire pour le moment')
        tout = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)
        self.assertNotIn('Léa', tout)
        self.assertNotIn('Martin', tout)
