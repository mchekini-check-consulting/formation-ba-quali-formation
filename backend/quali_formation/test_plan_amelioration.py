"""Plan d'amélioration (SCRUM-313, SCRUM-314), gardé après le retrait de l'Agent IA : responsables, accepter ou écarter
une action proposée, contrôles, droits, journal."""

import json
from datetime import date
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from quali_formation.models import ActionAmelioration, Formation, Session, Utilisateur
from quali_formation.tests import connecter

AUJOURD_HUI = date(2026, 12, 29)


class DecisionsTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme
        patch = mock.patch.object(timezone, 'localdate', return_value=AUJOURD_HUI)
        patch.start()
        self.addCleanup(patch.stop)
        self.formation = Formation.objects.create(reference='F-1', intitule='Management d’équipe', proprietaire=self.compte)
        session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 10), date_fin=date(2026, 12, 12))
        self.action, self.autre, self.troisieme = (
            ActionAmelioration.objects.create(organisme=self.organisme, texte=texte, origine='Rythme · 5 stagiaires',
                                              session=session, formation=self.formation)
            for texte in ('Ajouter 30 min d’exercices pratiques le jour 2', 'Joindre le plan d’accès à chaque convocation',
                          'Envoyer les supports une semaine avant'))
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
        reponse = self.accepter()
        self.assertEqual(reponse.status_code, 200, reponse.content)
        p = reponse.json()
        self.action.refresh_from_db()
        self.assertEqual((self.action.statut, self.action.responsable, self.action.echeance, self.action.decide_par),
                         ('A_FAIRE', self.collegue, date(2027, 1, 31), self.compte))
        self.assertIsNotNone(self.action.date_decision)
        self.assertEqual(self.action.formation, self.formation)  # l'origine ne change pas
        self.assertEqual([a['id'] for a in p['actions_proposees']], [self.autre.pk, self.troisieme.pk])
        self.assertEqual(p['actions_proposees'][0]['formation'], 'Management d’équipe')
        self.assertEqual((p['compteur'], p['plan']), (2, {'en_cours': 1}))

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
        self.assertEqual((self.action.statut, self.action.motif, self.action.decide_par),
                         ('ECARTEE', 'Pas prioritaire pour le moment', self.compte))
        self.assertTrue(ActionAmelioration.objects.filter(pk=self.action.pk).exists())  # jamais supprimée
        self.assertEqual([a['id'] for a in p['actions_proposees']], [self.autre.pk, self.troisieme.pk])
        self.assertEqual(p['plan'], {'en_cours': 0})

    def test_deja_decidee_409_autre_organisme_404_hors_gestionnaire_403(self):
        self.ecarter()
        for reponse in (self.accepter(), self.ecarter()):
            self.assertEqual((reponse.status_code, reponse.json()['detail']), (409, 'Cette action a déjà été décidée'))
        self.assertEqual(self.client.post('/agent-ia/actions/999999/accepter/', {}, content_type='application/json').status_code, 404)
        Utilisateur.objects.filter(pk=self.compte.pk).update(role=Utilisateur.Role.UTILISATEUR)
        self.assertEqual((self.accepter(self.autre).status_code, self.ecarter(action=self.autre).status_code,
                          self.client.get('/agent-ia/responsables/').status_code), (403, 403, 403))

    def test_journal_une_ligne_par_decision_sans_nom(self):
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.accepter()
            self.ecarter(action=self.autre)
        lignes = [r for r in logs.records if r.__dict__.get('class') == 'PlanAmeliorationService']
        self.assertEqual([r.__dict__['method'] for r in lignes], ['accepter', 'ecarter'])
        self.assertTrue(lignes[0].getMessage().startswith('ACCEPTER_ACTION'))
        self.assertEqual(lignes[1].__dict__['motif'], 'Pas prioritaire pour le moment')
        tout = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)
        self.assertNotIn('Léa', tout)
        self.assertNotIn('Martin', tout)
