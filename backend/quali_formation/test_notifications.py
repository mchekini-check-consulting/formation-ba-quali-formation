"""SCRUM-203 « Être prévenu avant un envoi « Me le rappeler » » : notifications créées par le planificateur,
GET /notifications/ et POST /notifications/<id>/lue."""

from datetime import datetime
from unittest import mock

from django.test import Client, override_settings

from quali_formation import envois_automatiques as auto
from quali_formation.envois import PARIS
from quali_formation.models import Envoi, Notification
from quali_formation.notifications import creer_les_rappels
from quali_formation.test_envois import EnvoisBase
from quali_formation.test_envois_automatiques import BOITE
from quali_formation.tests import connecter

VEILLE = datetime(2026, 12, 1, 9, 0, tzinfo=PARIS)
HEURE_AVANT = datetime(2026, 12, 2, 8, 0, tzinfo=PARIS)


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True, ADRESSE_FRONTEND='https://ecran.test')
class NotificationsTests(EnvoisBase):
    """Envoi « Me le rappeler » le 02/12/2026 à 09 h 00, programmé le 28/11 (EnvoisBase) : Convocation + questionnaire
    de la session « Excel avancé »."""

    def setUp(self):
        super().setUp()
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()

    def rappel(self, **changements):
        donnees = {'mode': 'RAPPEL', 'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}], **changements}
        reponse = self.envoi(**donnees)
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return Envoi.objects.get(pk=reponse.json()['id'])

    def cloche(self, client=None):
        reponse = (client or self.client).get('/notifications/')
        self.assertEqual(reponse.status_code, 200)
        return reponse.json()

    def textes(self):
        return [n['texte'] for n in self.cloche()['notifications']]

    # Critère 1 : la veille à la même heure, pastille +1 ; une seule fois
    def test_critere1_notification_la_veille_a_la_meme_heure(self):
        self.rappel()
        self.assertEqual(creer_les_rappels(datetime(2026, 12, 1, 8, 59, tzinfo=PARIS)), 0)
        self.assertEqual(creer_les_rappels(VEILLE), 1)
        self.assertEqual(creer_les_rappels(datetime(2026, 12, 1, 9, 1, tzinfo=PARIS)), 0)  # pas de doublon
        corps = self.cloche()
        self.assertEqual(corps['non_lues'], 1)
        self.assertEqual(corps['notifications'][0]['texte'], 'Convocation à envoyer demain à 09 h 00 · Excel avancé')
        self.assertEqual((corps['notifications'][0]['session'], corps['notifications'][0]['lue']),
                         (self.session.pk, False))
        self.assertEqual(corps['notifications'][0]['date'], '2026-12-01T09:00:00+01:00')

    # Critère 2 : une heure avant, seconde notification ; la plus récente en premier
    def test_critere2_seconde_notification_une_heure_avant(self):
        self.rappel()
        creer_les_rappels(VEILLE)
        self.assertEqual(creer_les_rappels(datetime(2026, 12, 2, 7, 59, tzinfo=PARIS)), 0)
        self.assertEqual(creer_les_rappels(HEURE_AVANT), 1)
        self.assertEqual(creer_les_rappels(datetime(2026, 12, 2, 8, 30, tzinfo=PARIS)), 0)
        self.assertEqual(creer_les_rappels(datetime(2026, 12, 2, 9, 0, tzinfo=PARIS)), 0)  # l'heure est arrivée
        self.assertEqual(self.textes(), ['Convocation à envoyer dans 1 heure · Excel avancé',
                                         'Convocation à envoyer demain à 09 h 00 · Excel avancé'])
        self.assertEqual(self.cloche()['non_lues'], 2)

    # Critère 3 : programmé à moins d'un jour -> seulement une heure avant
    def test_critere3_programme_a_moins_d_un_jour_une_seule_notification(self):
        with mock.patch('quali_formation.envois.maintenant_paris',
                        return_value=datetime(2026, 12, 2, 6, 0, tzinfo=PARIS)):
            self.rappel()
        self.assertEqual(creer_les_rappels(datetime(2026, 12, 2, 7, 0, tzinfo=PARIS)), 0)
        self.assertEqual(creer_les_rappels(HEURE_AVANT), 1)
        self.assertEqual(self.textes(), ['Convocation à envoyer dans 1 heure · Excel avancé'])

    def test_veille_rattrapee_apres_minuit_aujourd_hui_et_plusieurs_elements(self):
        self.rappel(elements=[{'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                              {'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}])
        creer_les_rappels(datetime(2026, 12, 2, 0, 10, tzinfo=PARIS))  # serveur arrêté la veille à 9 h
        attendu = f"Convocation + {self.questionnaire.nom} à envoyer aujourd'hui à 09 h 00 · Excel avancé"
        self.assertEqual(self.textes(), [attendu])

    # Critère 4 : clic -> lue, pastille -1
    def test_critere4_marquer_lue(self):
        self.rappel()
        creer_les_rappels(VEILLE)
        creer_les_rappels(HEURE_AVANT)
        premiere = self.cloche()['notifications'][1]
        reponse = self.client.post(f"/notifications/{premiere['id']}/lue")
        self.assertEqual(reponse.status_code, 204)
        corps = self.cloche()
        self.assertEqual((corps['non_lues'], corps['notifications'][1]['lue']), (1, True))

    # Critère 5 : envoyé à la main ou supprimé avant -> aucune notification ; non lues retirées (décision BA)
    def test_critere5_envoye_a_la_main_aucune_notification_et_non_lues_retirees(self):
        envoi = self.rappel()
        creer_les_rappels(VEILLE)
        self.assertEqual(self.client.post(f'{self.url()}{envoi.pk}/envoyer').status_code, 200)
        self.assertEqual(Envoi.objects.get(pk=envoi.pk).statut, 'ENVOYE')
        self.assertEqual(creer_les_rappels(HEURE_AVANT), 0)
        self.assertEqual(self.cloche(), {'non_lues': 0, 'notifications': []})

    def test_critere5_lue_gardee_apres_le_depart(self):
        envoi = self.rappel()
        creer_les_rappels(VEILLE)
        Notification.objects.update(lue=True)
        auto.expedier(Envoi.objects.get(pk=envoi.pk))
        self.assertEqual(len(self.textes()), 1)

    def test_critere5_supprime_aucune_notification(self):
        envoi = self.rappel()
        creer_les_rappels(VEILLE)
        self.assertEqual(self.client.delete(f'{self.url()}{envoi.pk}/').status_code, 204)
        self.assertEqual(creer_les_rappels(HEURE_AVANT), 0)
        self.assertEqual(self.cloche()['notifications'], [])

    # Critère 6 : « Automatique » -> aucune notification
    def test_critere6_automatique_aucune_notification(self):
        self.assertEqual(self.envoi().status_code, 201)
        self.assertEqual(creer_les_rappels(VEILLE) + creer_les_rappels(HEURE_AVANT), 0)

    # Critère 7 : seul le créateur est notifié ; jamais les notifications d'un autre
    def test_critere7_autre_utilisateur_rien(self):
        self.rappel()
        creer_les_rappels(VEILLE)
        autre = Client()
        connecter(autre, 'autre@organisme.fr')
        self.assertEqual(self.cloche(autre), {'non_lues': 0, 'notifications': []})
        notification = Notification.objects.get()
        self.assertEqual(autre.post(f'/notifications/{notification.pk}/lue').json()['code'], 'NOTIFICATION_INTROUVABLE')
        self.assertFalse(Notification.objects.get().lue)
        self.assertEqual(Client().get('/notifications/').status_code, 401)

    def test_createur_inconnu_aucune_notification(self):
        envoi = self.rappel()
        Envoi.objects.filter(pk=envoi.pk).update(cree_par=None)
        self.assertEqual(creer_les_rappels(VEILLE), 0)

    # Date modifiée : les notifications suivent la nouvelle date ; non lues de l'ancienne retirées, lues gardées
    def test_date_modifiee_les_notifications_suivent(self):
        envoi = self.rappel()
        creer_les_rappels(VEILLE)
        creer_les_rappels(HEURE_AVANT)
        Notification.objects.filter(type='VEILLE').update(lue=True)
        donnees = {'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
                   'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
                   'date': '2026-12-03', 'heure': '14:30', 'mode': 'RAPPEL'}
        self.assertEqual(self.client.put(f'{self.url()}{envoi.pk}/', donnees, content_type='application/json')
                         .status_code, 200)
        self.assertEqual(self.textes(), ['Convocation à envoyer demain à 09 h 00 · Excel avancé'])  # lue, gardée
        self.assertEqual(creer_les_rappels(datetime(2026, 12, 2, 14, 30, tzinfo=PARIS)), 1)
        self.assertEqual(creer_les_rappels(datetime(2026, 12, 3, 13, 30, tzinfo=PARIS)), 1)
        self.assertEqual(self.textes()[:2], ['Convocation à envoyer dans 1 heure · Excel avancé',
                                             'Convocation à envoyer demain à 14 h 30 · Excel avancé'])

    def test_modification_sans_changer_la_date_garde_les_notifications(self):
        envoi = self.rappel()
        creer_les_rappels(VEILLE)
        donnees = {'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
                   'destinataires': [{'categorie': 'APPRENANT', 'id': self.paul.pk}],
                   'date': '2026-12-02', 'heure': '09:00', 'mode': 'RAPPEL'}
        self.client.put(f'{self.url()}{envoi.pk}/', donnees, content_type='application/json')
        self.assertEqual(self.cloche()['non_lues'], 1)

    def test_passe_en_automatique_plus_de_notification(self):
        envoi = self.rappel()
        creer_les_rappels(VEILLE)
        donnees = {'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
                   'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
                   'date': '2026-12-02', 'heure': '09:00', 'mode': 'AUTOMATIQUE'}
        self.client.put(f'{self.url()}{envoi.pk}/', donnees, content_type='application/json')
        self.assertEqual(self.cloche()['non_lues'], 0)
        self.assertEqual(creer_les_rappels(HEURE_AVANT), 0)

    def test_planificateur_cree_les_rappels(self):
        self.rappel()
        # La boucle ferme les connexions trop vieilles (close_old_connections) : en test, sur PostgreSQL, elle fermait
        # celle du test (transaction en cours) -> « the connection is closed », puis les tests suivants en cascade.
        # Neutralisée ici : la fermeture des connexions n'est pas ce que vérifie ce test.
        with mock.patch('quali_formation.notifications.maintenant_paris', return_value=VEILLE), \
                mock.patch('quali_formation.envois_automatiques.close_old_connections'), \
                mock.patch('quali_formation.envois_automatiques.envoyer_les_envois_dus'), \
                mock.patch('quali_formation.envois_automatiques.time.sleep', side_effect=lambda _: auto._demarre.clear()):
            auto._demarre.set()
            auto._boucle()
        self.assertEqual(Notification.objects.count(), 1)

    def test_doublon_simultane_ignore(self):
        self.rappel()
        with mock.patch('quali_formation.notifications.Notification.objects.filter') as filtre:
            filtre.return_value.exists.return_value = False
            creer_les_rappels(VEILLE)
            self.assertEqual(creer_les_rappels(VEILLE), 0)  # contrainte d'unicité : créée par un autre serveur
        self.assertEqual(Notification.objects.count(), 1)
