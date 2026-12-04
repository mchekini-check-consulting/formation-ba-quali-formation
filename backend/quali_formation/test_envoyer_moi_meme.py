"""SCRUM-176 « Envoyer moi-même un envoi programmé » : POST /sessions/<id>/envois/<envoi>/envoyer."""

import re
from datetime import datetime
from smtplib import SMTPException
from unittest import mock

from django.core import mail
from django.test import Client, override_settings

from quali_formation import envois_automatiques as auto
from quali_formation.envois import PARIS
from quali_formation.models import DocumentEnvoye, Envoi
from quali_formation.test_envois import EnvoisBase
from quali_formation.test_envois_automatiques import A_L_HEURE, BOITE
from quali_formation.tests import connecter

# Le 28/11/2026 à 10:00 à Paris (« maintenant » de EnvoisBase) : avant la date des envois (02/12/2026 à 09:00)
AVANT_LA_DATE = datetime(2026, 11, 28, 10, 0, tzinfo=PARIS)


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True, ADRESSE_FRONTEND='https://ecran.test')
class EnvoyerMoiMemeTests(EnvoisBase):

    def setUp(self):
        super().setUp()
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()

    def programmer(self, **changements):
        reponse = self.envoi(**changements)
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return Envoi.objects.get(pk=reponse.json()['id'])

    def envoyer(self, envoi, client=None):
        return (client or self.client).post(f'{self.url()}{envoi.pk}/envoyer')

    # Critère 1 : « Me le rappeler » arrivé à sa date -> rien ne part tout seul
    def test_critere1_me_le_rappeler_ne_part_jamais_seul(self):
        envoi = self.programmer(mode='RAPPEL')
        self.assertEqual(auto.envoyer_les_envois_dus(datetime(2026, 12, 9, 9, 0, tzinfo=PARIS)), 0)
        envoi.refresh_from_db()
        self.assertEqual(envoi.statut, Envoi.Statut.PROGRAMME)
        self.assertEqual(len(mail.outbox), 0)

    # Critère 2 : « Envoyer » confirmé -> e-mails reçus, frise « Envoyé »
    def test_critere2_me_le_rappeler_envoye_a_la_main(self):
        envoi = self.programmer(mode='RAPPEL')
        reponse = self.envoyer(envoi)
        self.assertEqual(reponse.status_code, 200, reponse.content)
        corps = reponse.json()
        self.assertEqual((corps['statut'], corps['motif_non_envoi']), ('ENVOYE', ''))
        self.assertIsNotNone(corps['depart'])
        self.assertEqual(len(mail.outbox), 3)  # un e-mail par destinataire
        self.assertEqual(DocumentEnvoye.objects.filter(envoi=envoi).count(), 3)  # PDF conservés (SCRUM-174)
        self.assertEqual(self.client.get(self.url()).json()['envois'][0]['statut'], 'ENVOYE')

    def test_meme_e_mail_que_le_depart_automatique(self):
        a_la_main = self.programmer()
        self.envoyer(a_la_main)
        tout_seul = self.programmer()
        auto.envoyer_les_envois_dus(A_L_HEURE)
        manuel, automatique = mail.outbox[:3], mail.outbox[3:]
        # Seul le lien personnel du questionnaire change (un par destinataire et par envoi)
        sans_lien = lambda e: (e.subject, re.sub(r'/repondre/\S+', '/repondre/…', e.body), e.to, e.from_email, e.reply_to)
        for a, b in zip(manuel, automatique, strict=True):
            self.assertEqual(sans_lien(a), sans_lien(b))
            self.assertEqual([p[0] for p in a.attachments], [p[0] for p in b.attachments])
        tout_seul.refresh_from_db()
        self.assertEqual(tout_seul.statut, Envoi.Statut.ENVOYE)

    # Critère 4 : « Automatique » envoyé à la main avant sa date -> part tout de suite, ne repart pas à sa date
    def test_critere4_automatique_envoye_avant_sa_date_ne_repart_pas(self):
        envoi = self.programmer()
        with mock.patch('quali_formation.envois_automatiques.timezone.now', return_value=AVANT_LA_DATE):
            self.assertEqual(self.envoyer(envoi).json()['depart'], {'date': '2026-11-28', 'heure': '10:00'})
        self.assertEqual(len(mail.outbox), 3)
        self.assertEqual(auto.envoyer_les_envois_dus(A_L_HEURE), 0)
        self.assertEqual(len(mail.outbox), 3)

    # Critère 5 : déjà parti -> plus d'envoi possible (l'écran n'affiche plus le bouton)
    def test_critere5_deja_parti_409(self):
        envoi = self.programmer()
        self.envoyer(envoi)
        reponse = self.envoyer(envoi)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'ENVOI_DEJA_PARTI'))
        self.assertEqual(len(mail.outbox), 3)

    # Décision BA : échec comme au départ automatique (« Non envoyé » et sa raison), ne repart pas tout seul ;
    # « Envoyer » réessaie un envoi « Non envoyé »
    def test_echec_non_envoye_puis_reessai(self):
        envoi = self.programmer()
        with mock.patch('django.core.mail.backends.locmem.EmailBackend.send_messages', side_effect=SMTPException):
            corps = self.envoyer(envoi).json()
        self.assertEqual((corps['statut'], corps['motif_non_envoi']), ('NON_ENVOYE', auto.MOTIF_SERVEUR_REFUS))
        self.assertEqual(auto.envoyer_les_envois_dus(A_L_HEURE), 0)
        self.assertEqual(len(mail.outbox), 0)
        self.assertEqual(self.envoyer(envoi).json()['statut'], 'ENVOYE')
        self.assertEqual(len(mail.outbox), 3)

    def test_sans_adresse_du_centre(self):
        org = self.compte.organisme
        org.email_envoi = ''
        org.save()
        corps = self.envoyer(self.programmer()).json()
        self.assertEqual((corps['statut'], corps['motif_non_envoi']), ('NON_ENVOYE', auto.MOTIF_ADRESSE_CENTRE))

    def test_autre_centre_inconnu_ou_non_connecte(self):
        envoi = self.programmer()
        autre = Client()
        connecter(autre, 'autre@organisme.fr')
        reponse = self.envoyer(envoi, autre)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))
        reponse = self.client.post(f'{self.url()}999999/envoyer')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'ENVOI_INTROUVABLE'))
        self.assertEqual(self.envoyer(envoi, Client()).status_code, 401)
        self.assertEqual(len(mail.outbox), 0)
        envoi.refresh_from_db()
        self.assertEqual(envoi.statut, Envoi.Statut.PROGRAMME)
