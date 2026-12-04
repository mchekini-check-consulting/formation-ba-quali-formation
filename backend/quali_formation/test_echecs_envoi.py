"""SCRUM-208 « Être averti d'un échec d'envoi et renvoyer » : échec par destinataire, pastille (nombre d'échecs),
fenêtre « Destinataires », PUT …/destinataires/<d>/email, POST …/envois/<envoi>/renvoyer, notification."""

from smtplib import SMTPRecipientsRefused, SMTPServerDisconnected
from unittest import mock

from django.core import mail
from django.core.mail.backends.locmem import EmailBackend
from django.test import Client, override_settings

from quali_formation import envois_automatiques as auto
from quali_formation.models import (
    DocumentEnvoye,
    Envoi,
    EnvoiDestinataire,
    Notification,
)
from quali_formation.test_envois import EnvoisBase
from quali_formation.test_envois_automatiques import A_L_HEURE, BOITE
from quali_formation.tests import connecter

ENVOI_ORIGINAL = EmailBackend.send_messages


def serveur(refus=None, panne_apres=None):
    """Faux serveur d'e-mails : `refus` = {adresse: code SMTP} refusées ; `panne_apres` : coupure après n e-mails."""
    refus = refus or {}
    envoyes = []

    def envoyer(backend, messages):
        adresse = messages[0].to[0]
        if panne_apres is not None and len(envoyes) >= panne_apres:
            raise SMTPServerDisconnected('coupure')
        if adresse in refus:
            raise SMTPRecipientsRefused({adresse: (refus[adresse], b'refus')})
        envoyes.append(adresse)
        return ENVOI_ORIGINAL(backend, messages)
    return mock.patch.object(EmailBackend, 'send_messages', envoyer)


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True, ADRESSE_FRONTEND='https://ecran.test')
class EchecsBase(EnvoisBase):
    """Envoi de la Convocation le 02/12 à 9 h à Sophie Leroy, Paul Durand (apprenants) et Nadia Haddad (formatrice) ;
    Atelier Leroy (entreprise, interlocuteur rh@leroy.fr) selon les tests."""

    def setUp(self):
        super().setUp()
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()

    def programmer(self, destinataires=None):
        destinataires = destinataires or ([{'categorie': 'APPRENANT', 'id': a.pk} for a in (self.sophie, self.paul)]
                                          + [{'categorie': 'FORMATEUR', 'id': self.nadia.pk}])
        reponse = self.envoi(elements=[{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}], destinataires=destinataires)
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return Envoi.objects.get(pk=reponse.json()['id'])

    def partir(self, **faux_serveur):
        mail.outbox = []
        with serveur(**faux_serveur):
            auto.envoyer_les_envois_dus(A_L_HEURE)
        return sorted(m.to[0] for m in mail.outbox)

    def frise(self):
        return self.client.get(self.url()).json()['envois'][0]

    def fenetre(self, envoi):
        return {d['nom']: d for d in self.client.get(f'{self.url()}{envoi.pk}/destinataires/').json()['destinataires']}

    def renvoyer(self, envoi, client=None, **faux_serveur):
        mail.outbox = []
        with serveur(**faux_serveur):
            return (client or self.client).post(f'{self.url()}{envoi.pk}/renvoyer')

    def corriger(self, envoi, nom, email, client=None):
        d = EnvoiDestinataire.objects.get(envoi=envoi, nom=nom)
        return (client or self.client).put(f'{self.url()}{envoi.pk}/destinataires/{d.pk}/email', {'email': email},
                                           content_type='application/json')

    def cloche(self):
        return [n['texte'] for n in self.client.get('/notifications/').json()['notifications'] if not n['lue']]


class EchecsEnvoiTests(EchecsBase):

    # Critère 1 : une adresse fausse -> les autres reçoivent, « Envoyé · 1 échec », notification
    def test_critere1_un_echec_les_autres_recoivent(self):
        self.programmer()
        recus = self.partir(refus={'paul@exemple.fr': 550})
        self.assertEqual(recus, ['nadia@exemple.fr', 'sophie@exemple.fr'])
        frise = self.frise()
        self.assertEqual((frise['statut'], frise['echecs']), ('ENVOYE', 1))
        self.assertEqual(self.cloche(), ["1 échec d'envoi · Convocation · Excel avancé"])

    # Critère 2 : fenêtre « Destinataires » : échec, adresse et motif
    def test_critere2_fenetre_echec_adresse_et_motif(self):
        envoi = self.programmer()
        self.partir(refus={'paul@exemple.fr': 550, 'nadia@exemple.fr': 552})
        lignes = self.fenetre(envoi)
        self.assertEqual({n: (d['etat'], d['email'], d['motif']) for n, d in lignes.items()}, {
            'Sophie Leroy': ('ENVOYE', 'sophie@exemple.fr', ''),
            'Paul Durand': ('ECHEC', 'paul@exemple.fr', 'Adresse introuvable'),
            'Nadia Haddad': ('ECHEC', 'nadia@exemple.fr', 'Boîte pleine')})
        self.assertEqual((lignes['Paul Durand']['documents'], lignes['Paul Durand']['envoye']), ([], None))
        self.assertEqual(self.cloche(), ["2 échecs d'envoi · Convocation · Excel avancé"])

    def test_autre_code_de_refus(self):
        envoi = self.programmer()
        self.partir(refus={'paul@exemple.fr': 450})
        self.assertEqual(self.fenetre(envoi)['Paul Durand']['motif'], 'Adresse refusée par le serveur d’e-mails')

    # Critère 3 : adresse corrigée, « Renvoyer » -> seul ce destinataire reçoit, la pastille redevient « Envoyé »
    def test_critere3_corriger_puis_renvoyer(self):
        envoi = self.programmer()
        self.partir(refus={'paul@exemple.fr': 550})
        self.assertEqual(self.corriger(envoi, 'Paul Durand', ' paul.durand@exemple.fr ').json(),
                         {'id': EnvoiDestinataire.objects.get(envoi=envoi, nom='Paul Durand').pk,
                          'email': 'paul.durand@exemple.fr'})
        self.paul.refresh_from_db()
        self.assertEqual(self.paul.email, 'paul.durand@exemple.fr')  # enregistrée sur la fiche
        reponse = self.renvoyer(envoi, refus={'paul@exemple.fr': 550})
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.assertEqual(reponse.json()['echecs'], 0)
        self.assertEqual([m.to for m in mail.outbox], [['paul.durand@exemple.fr']])
        paul = self.fenetre(envoi)['Paul Durand']
        self.assertEqual((paul['etat'], paul['email'], paul['documents'][0]['nom']),
                         ('ENVOYE', 'paul.durand@exemple.fr', 'Convocation'))
        self.assertEqual(DocumentEnvoye.objects.filter(envoi=envoi).count(), 3)
        self.assertEqual(self.cloche(), [])  # tous partis : la notification non lue est retirée

    # Critère 4 : « Renvoyer » sans corriger -> nouvel échec, la pastille reste orange
    def test_critere4_renvoyer_sans_corriger_nouvel_echec(self):
        envoi = self.programmer()
        self.partir(refus={'paul@exemple.fr': 550})
        reponse = self.renvoyer(envoi, refus={'paul@exemple.fr': 550})
        self.assertEqual((reponse.status_code, reponse.json()['echecs']), (200, 1))
        self.assertEqual(mail.outbox, [])
        self.assertEqual(self.cloche(), ["1 échec d'envoi · Convocation · Excel avancé"])
        self.assertEqual(Notification.objects.filter(type='ECHEC').count(), 1)  # l'ancienne non lue remplacée

    # Critère 5 : adresse retirée de la fiche après la programmation -> « Aucune adresse e-mail »
    def test_critere5_adresse_retiree_apres_programmation(self):
        envoi = self.programmer()
        self.paul.email = ''
        self.paul.save()
        self.assertEqual(self.partir(), ['nadia@exemple.fr', 'sophie@exemple.fr'])
        paul = self.fenetre(envoi)['Paul Durand']
        self.assertEqual((paul['etat'], paul['email'], paul['motif']), ('ECHEC', '', 'Aucune adresse e-mail'))

    def test_adresse_changee_apres_programmation_utilisee(self):
        envoi = self.programmer()
        self.sophie.email = 'sophie.nouvelle@exemple.fr'
        self.sophie.save()
        self.assertIn('sophie.nouvelle@exemple.fr', self.partir())
        self.assertEqual(self.fenetre(envoi)['Sophie Leroy']['email'], 'sophie.nouvelle@exemple.fr')

    def test_fiche_supprimee_adresse_de_la_programmation(self):
        envoi = self.programmer()
        self.paul.delete()
        self.assertIn('paul@exemple.fr', self.partir())
        self.assertEqual(self.fenetre(envoi)['Paul Durand']['etat'], 'ENVOYE')

    def test_entreprise_corrigee_sur_l_interlocuteur_ou_sur_sa_fiche(self):
        envoi = self.programmer([{'categorie': 'ENTREPRISE', 'id': self.leroy.pk}])
        self.partir(refus={'rh@leroy.fr': 550})
        self.corriger(envoi, 'Atelier Leroy', 'drh@leroy.fr')
        self.leroy.refresh_from_db()
        self.assertEqual(self.leroy.interlocuteur_email, 'drh@leroy.fr')
        self.leroy.interlocuteur_email = self.leroy.interlocuteur_nom = self.leroy.interlocuteur_prenom = ''
        self.leroy.save()
        self.corriger(envoi, 'Atelier Leroy', 'contact@leroy.fr')
        self.leroy.refresh_from_db()
        self.assertEqual(self.leroy.email, 'contact@leroy.fr')
        self.renvoyer(envoi)
        self.assertEqual([m.to for m in mail.outbox], [['contact@leroy.fr']])

    def test_corriger_fiche_supprimee_et_refus(self):
        envoi = self.programmer()
        self.partir(refus={'paul@exemple.fr': 550})
        self.paul.delete()
        self.assertEqual(self.corriger(envoi, 'Paul Durand', 'paul2@exemple.fr').status_code, 200)
        self.assertEqual(self.corriger(envoi, 'Paul Durand', 'pas-une-adresse').json()['code'], 'EMAIL_INVALIDE')
        self.assertEqual(self.client.put(
            f"{self.url()}{envoi.pk}/destinataires/{EnvoiDestinataire.objects.get(envoi=envoi, nom='Paul Durand').pk}"
            '/email', {'email': 42}, content_type='application/json').json()['code'], 'EMAIL_INVALIDE')
        self.assertEqual(self.corriger(envoi, 'Sophie Leroy', 'x@exemple.fr').json()['code'], 'PAS_EN_ECHEC')
        reponse = self.client.put(f'{self.url()}{envoi.pk}/destinataires/999999/email', {'email': 'x@exemple.fr'},
                                  content_type='application/json')
        self.assertEqual(reponse.json()['code'], 'DESTINATAIRE_INTROUVABLE')

    def test_renvoyer_refus(self):
        envoi = self.programmer()
        self.assertEqual(self.renvoyer(envoi).json()['code'], 'AUCUN_ECHEC')  # pas encore parti
        self.partir()
        self.assertEqual(self.renvoyer(envoi).json()['code'], 'AUCUN_ECHEC')  # aucun échec
        EnvoiDestinataire.objects.filter(envoi=envoi, nom='Paul Durand').update(statut='ECHEC')
        org = self.compte.organisme
        org.email_envoi = ''
        org.save()
        reponse = self.renvoyer(envoi)
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, auto.MOTIF_ADRESSE_CENTRE))
        org.email_envoi = 'contact@centre.fr'
        org.save()
        reponse = self.renvoyer(envoi, panne_apres=0)
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, auto.MOTIF_SERVEUR_REFUS))
        self.assertEqual(EnvoiDestinataire.objects.get(envoi=envoi, nom='Paul Durand').statut, 'ECHEC')

    def test_coupure_du_serveur_en_cours_d_envoi(self):
        envoi = self.programmer()
        self.assertEqual(len(self.partir(panne_apres=1)), 1)  # le premier est parti, puis le serveur coupe
        lignes = self.fenetre(envoi)
        self.assertEqual(sorted(d['etat'] for d in lignes.values()), ['ECHEC', 'ECHEC', 'ENVOYE'])
        self.assertEqual({d['motif'] for d in lignes.values() if d['etat'] == 'ECHEC'}, {auto.MOTIF_SERVEUR_REFUS})

    def test_serveur_indisponible_des_le_debut_non_envoye(self):
        self.programmer()
        self.partir(panne_apres=0)
        frise = self.frise()
        self.assertEqual((frise['statut'], frise['motif_non_envoi'], frise['echecs']),
                         ('NON_ENVOYE', auto.MOTIF_SERVEUR_REFUS, 0))

    def test_createur_inconnu_pas_de_notification(self):
        envoi = self.programmer()
        Envoi.objects.filter(pk=envoi.pk).update(cree_par=None)
        self.partir(refus={'paul@exemple.fr': 550})
        self.assertEqual(Notification.objects.count(), 0)

    # Critère 6 : échecs d'un autre centre jamais affichés ni modifiables
    def test_critere6_autre_centre(self):
        envoi = self.programmer()
        self.partir(refus={'paul@exemple.fr': 550})
        autre = Client()
        connecter(autre, 'autre@organisme.fr')
        self.assertEqual(self.renvoyer(envoi, autre).json()['code'], 'SESSION_INTROUVABLE')
        self.assertEqual(self.corriger(envoi, 'Paul Durand', 'x@exemple.fr', autre).json()['code'],
                         'SESSION_INTROUVABLE')
        self.assertEqual(autre.get('/notifications/').json()['notifications'], [])
