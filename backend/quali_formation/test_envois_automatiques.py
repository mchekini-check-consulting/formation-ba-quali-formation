"""SCRUM-175 « Envoyer automatiquement un envoi à la date prévue » : expédition des envois arrivés à leur heure."""

from datetime import datetime
from smtplib import SMTPException
from unittest import mock

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings

from quali_formation import envois_automatiques as auto
from quali_formation.envois import PARIS
from quali_formation.models import DocumentEnvoye, DocumentGenere, Envoi, ModeleOrigine
from quali_formation.test_documents_session import texte_pdf
from quali_formation.test_envois import EnvoisBase

BOITE = {'default': {'BACKEND': 'django.core.mail.backends.locmem.EmailBackend'}}
# Le 02/12/2026 à 09:00 à Paris (date et heure des envois de EnvoisBase)
A_L_HEURE = datetime(2026, 12, 2, 9, 0, tzinfo=PARIS)


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True, ADRESSE_FRONTEND='https://ecran.test')
class EnvoisAutomatiquesTests(EnvoisBase):

    def setUp(self):
        super().setUp()
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()

    def programmer(self, **changements):
        reponse = self.envoi(**changements)
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return Envoi.objects.get(pk=reponse.json()['id'])

    def partir(self, maintenant=A_L_HEURE):
        return auto.envoyer_les_envois_dus(maintenant)

    # Critère 1 : à l'heure, les e-mails partent, la frise affiche « Envoyé », plus de stylo ni de corbeille
    def test_critere1_envoi_arrive_a_son_heure(self):
        envoi = self.programmer()
        self.assertEqual(self.partir(datetime(2026, 12, 2, 8, 59, tzinfo=PARIS)), 0)
        self.assertEqual(len(mail.outbox), 0)
        self.assertEqual(self.partir(), 1)
        self.assertEqual(len(mail.outbox), 3)
        envoi.refresh_from_db()
        self.assertEqual((envoi.statut, envoi.motif_non_envoi), (Envoi.Statut.ENVOYE, ''))
        liste = self.client.get(self.url()).json()['envois'][0]
        self.assertEqual(liste['statut'], 'ENVOYE')
        self.assertIsNotNone(liste['depart'])
        # Déjà parti : ne repart pas, ne se modifie ni ne se supprime plus
        self.assertEqual(self.partir(), 0)
        self.assertEqual(self.client.delete(f'{self.url()}{envoi.pk}/').status_code, 409)
        modif = self.client.put(f'{self.url()}{envoi.pk}/', {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
            'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
            'date': '2026-12-04', 'heure': '09:00', 'mode': 'AUTOMATIQUE'}, content_type='application/json')
        self.assertEqual((modif.status_code, modif.json()['code']), (409, 'ENVOI_DEJA_PARTI'))

    def test_depart_en_heure_de_paris(self):
        self.programmer()
        self.partir(datetime(2026, 12, 2, 9, 0, tzinfo=PARIS))
        corps = self.client.get(self.url()).json()['envois'][0]
        self.assertEqual(corps['depart']['date'], datetime.now(PARIS).date().isoformat())

    # Critère 2 : convocation, fichier importé et questionnaire → un seul e-mail avec le PDF, le fichier et le lien
    def test_critere2_un_seul_email_avec_pdf_fichier_et_lien(self):
        fichier = self.client.post(f'{self.url()}fichiers/', {
            'fichier': SimpleUploadedFile('Plan d’accès.pdf', b'%PDF-1.4 plan')}).json()
        self.programmer(elements=[{'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                                  {'type': 'FICHIER', 'reference': str(fichier['id'])},
                                  {'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}],
                        destinataires=[{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.partir()
        self.assertEqual(len(mail.outbox), 1)
        email = mail.outbox[0]
        self.assertEqual((email.to, email.from_email, email.reply_to),
                         (['sophie@exemple.fr'], 'contact@centre.fr', ['contact@centre.fr']))
        noms = [p[0] for p in email.attachments]
        self.assertEqual(noms, ['Convocation - Sophie Leroy.pdf', 'Plan d’accès.pdf'])
        self.assertTrue(email.attachments[0][1].startswith(b'%PDF'))
        self.assertEqual(email.attachments[1][1:], (b'%PDF-1.4 plan', 'application/pdf'))
        self.assertEqual(email.subject, 'Documents – Excel avancé')
        self.assertIn('Bonjour Sophie,', email.body)
        self.assertIn('ci-joint Convocation et Plan d’accès.pdf concernant la formation « Excel avancé », '
                      'du 03/12/2026 au 05/12/2026.', email.body)
        self.assertIn('Merci de répondre à ce questionnaire : https://ecran.test/repondre/', email.body)
        self.assertTrue(email.body.endswith(f'Cordialement,\n{self.compte.organisme.raison_sociale}'))
        # Le PDF est conservé tel qu'il est parti (SCRUM-174), pas le fichier importé (déjà conservé avec l'envoi) ; il
        # n'apparaît pas dans les documents générés de la session (décision BA)
        conserve = DocumentEnvoye.objects.get()
        self.assertEqual((conserve.destinataire.nom, conserve.element.reference, conserve.nom, bytes(conserve.fichier)),
                         ('Sophie Leroy', 'CONVOCATION', 'Convocation - Sophie Leroy.pdf', email.attachments[0][1]))
        self.assertIsNotNone(conserve.date_envoi)
        self.assertEqual(str(conserve), f'Convocation - Sophie Leroy.pdf ({conserve.envoi_id})')
        self.assertEqual(DocumentGenere.objects.count(), 0)

    # Critère 3 : 3 apprenants → 3 e-mails, chacun avec son prénom et son PDF
    def test_critere3_un_email_par_apprenant(self):
        self.thomas.email = 'thomas@exemple.fr'
        self.thomas.save()
        self.programmer(elements=[{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
                        destinataires=[{'categorie': 'APPRENANT', 'id': a.pk}
                                       for a in (self.sophie, self.thomas, self.paul)])
        self.partir()
        self.assertEqual(len(mail.outbox), 3)
        for email, prenom, nom in zip(mail.outbox, ('Sophie', 'Thomas', 'Paul'), ('Leroy', 'Petit', 'Durand'),
                                      strict=True):
            self.assertIn(f'Bonjour {prenom},', email.body)
            self.assertEqual(email.subject, 'Convocation – Excel avancé')
            self.assertEqual([p[0] for p in email.attachments], [f'Convocation - {prenom} {nom}.pdf'])
            # Sans questionnaire, sa ligne disparaît
            self.assertNotIn('questionnaire', email.body)
        # Un PDF conservé par destinataire, identique à celui de son e-mail
        conserves = {d.destinataire.email: bytes(d.fichier) for d in DocumentEnvoye.objects.select_related('destinataire')}
        self.assertEqual(conserves, {e.to[0]: e.attachments[0][1] for e in mail.outbox})

    # Critère 4 : « Me le rappeler » ou supprimé avant sa date → rien ne part
    def test_critere4_rappel_et_supprime_ne_partent_pas(self):
        rappel = self.programmer(mode='RAPPEL')
        supprime = self.programmer()
        self.assertEqual(self.client.delete(f'{self.url()}{supprime.pk}/').status_code, 204)
        self.assertEqual(self.partir(), 0)
        self.assertEqual(len(mail.outbox), 0)
        rappel.refresh_from_db()
        self.assertEqual(rappel.statut, Envoi.Statut.PROGRAMME)

    def test_entreprise_et_formateur(self):
        """Entreprise : son interlocuteur (prénom absent → « Bonjour, ») ; formateur : son prénom ; questionnaire seul :
        son nom en objet et pas de ligne « ci-joint »."""
        self.programmer(elements=[{'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}],
                        destinataires=[{'categorie': 'ENTREPRISE', 'id': self.leroy.pk},
                                       {'categorie': 'FORMATEUR', 'id': self.nadia.pk}])
        self.partir()
        entreprise, formateur = mail.outbox
        self.assertEqual(entreprise.to, ['rh@leroy.fr'])
        self.assertTrue(entreprise.body.startswith('Bonjour,\n'))
        self.assertTrue(formateur.body.startswith('Bonjour Nadia,\n'))
        self.assertEqual(entreprise.subject, f'{self.questionnaire.nom} – Excel avancé')
        self.assertNotIn('ci-joint', entreprise.body)
        self.assertEqual(entreprise.attachments, [])

    def test_attestation_sans_entreprise_le_nom_reste_affiche(self):
        """Correctif SCRUM-220 : apprenant sans entreprise (Thomas) : son nom dans l'attestation envoyée, sans la
        mention « salarié(e) de » ; salariée (Sophie) : son nom et son entreprise."""
        self.thomas.email = 'thomas@exemple.fr'
        self.thomas.save()
        self.programmer(elements=[{'type': 'DOCUMENT', 'reference': 'ATTESTATION'}],
                        destinataires=[{'categorie': 'APPRENANT', 'id': a.pk} for a in (self.thomas, self.sophie)])
        self.partir()
        thomas, sophie = (texte_pdf(e.attachments[0][1]) for e in mail.outbox)
        self.assertIn('Thomas Petit', thomas)
        self.assertNotIn('salarié', thomas)
        self.assertIn('Sophie Leroy', sophie)
        self.assertIn('salarié(e) de Atelier Leroy', sophie)

    def test_convention_et_document_de_session(self):
        self.programmer(elements=[{'type': 'DOCUMENT', 'reference': 'CONVENTION'},
                                  {'type': 'DOCUMENT', 'reference': 'PROGRAMME'}],
                        destinataires=[{'categorie': 'ENTREPRISE', 'id': self.leroy.pk}])
        self.partir()
        self.assertEqual([p[0] for p in mail.outbox[0].attachments],
                         ['Convention de formation - Atelier Leroy.pdf', 'Programme de la formation - Atelier Leroy.pdf'])

    def test_plusieurs_questionnaires(self):
        autre = type(self.questionnaire).objects.filter(type='QUESTIONNAIRE').exclude(pk=self.questionnaire.pk).first()
        self.programmer(elements=[{'type': 'QUESTIONNAIRE', 'reference': f'origine-{q.code}'}
                                  for q in (self.questionnaire, autre)],
                        destinataires=[{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.partir()
        email = mail.outbox[0]
        self.assertIn(f'{self.questionnaire.nom} : https://ecran.test/repondre/', email.body)
        self.assertIn(f' ; {autre.nom} : https://ecran.test/repondre/', email.body)
        self.assertEqual(email.subject, f'{self.questionnaire.nom} et {autre.nom} – Excel avancé')

    def test_texte_personnalise_de_parametres(self):
        org = self.compte.organisme
        org.objet_email, org.texte_email = '[Prénom] : [Document]', 'Hello [Prénom] de [Organisme]'
        org.save()
        self.programmer(destinataires=[{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.partir()
        self.assertEqual((mail.outbox[0].subject, mail.outbox[0].body),
                         ('Sophie : Convocation', f'Hello Sophie de {org.raison_sociale}'))

    # Décision BA : l'envoi qui ne peut pas partir est « Non envoyé », avec sa raison ; corrigé, il est reprogrammé
    def verifier_non_envoye(self, envoi, motif):
        envoi.refresh_from_db()
        self.assertEqual((envoi.statut, envoi.motif_non_envoi), (Envoi.Statut.NON_ENVOYE, motif))
        self.assertEqual(len(mail.outbox), 0)
        self.assertEqual(self.partir(), 0)  # ne repart pas tout seul
        self.assertEqual(DocumentEnvoye.objects.count(), 0)  # rien n'est conservé s'il n'est pas parti

    def test_sans_adresse_du_centre(self):
        org = self.compte.organisme
        org.email_envoi = ''
        org.save()
        envoi = self.programmer()
        self.partir()
        self.verifier_non_envoye(envoi, auto.MOTIF_ADRESSE_CENTRE)
        corps = self.client.get(self.url()).json()['envois'][0]
        self.assertEqual((corps['statut'], corps['motif_non_envoi']), ('NON_ENVOYE', auto.MOTIF_ADRESSE_CENTRE))
        # Corrigé et reprogrammé : de nouveau programmé, il part à sa nouvelle heure
        modif = self.client.put(f'{self.url()}{envoi.pk}/', {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
            'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
            'date': '2026-12-04', 'heure': '09:00', 'mode': 'AUTOMATIQUE'}, content_type='application/json')
        self.assertEqual((modif.status_code, modif.json()['statut'], modif.json()['depart']), (200, 'PROGRAMME', None))
        org.email_envoi = 'contact@centre.fr'
        org.save()
        self.assertEqual(self.partir(datetime(2026, 12, 4, 9, 0, tzinfo=PARIS)), 1)
        self.assertEqual(len(mail.outbox), 1)

    @override_settings(ENVOI_EMAILS_ACTIF=False)
    def test_sans_serveur_d_emails(self):
        envoi = self.programmer()
        self.partir()
        self.verifier_non_envoye(envoi, auto.MOTIF_SERVEUR_ABSENT)

    def test_serveur_qui_refuse(self):
        envoi = self.programmer()
        with mock.patch.object(type(mail.mailers.default), 'send_messages', side_effect=SMTPException('refus')):
            self.partir()
        self.verifier_non_envoye(envoi, auto.MOTIF_SERVEUR_REFUS)

    def test_document_qui_ne_peut_pas_etre_prepare(self):
        envoi = self.programmer()
        with mock.patch('quali_formation.envois_automatiques.pdf_depuis_html', side_effect=auto.PdfImpossible()):
            self.partir()
        self.verifier_non_envoye(envoi, auto.MOTIF_DOCUMENT)

    def test_modele_supprime(self):
        envoi = self.programmer()
        ModeleOrigine.objects.filter(type='CONVOCATION').delete()
        self.partir()
        self.verifier_non_envoye(envoi, auto.MOTIF_DOCUMENT)

    def test_fichier_disparu(self):
        fichier = self.client.post(f'{self.url()}fichiers/', {'fichier': SimpleUploadedFile('a.pdf', b'%PDF')}).json()
        envoi = self.programmer(elements=[{'type': 'FICHIER', 'reference': str(fichier['id'])}])
        envoi.fichiers.all().delete()
        self.partir()
        self.verifier_non_envoye(envoi, auto.MOTIF_DOCUMENT)

    def test_horloge_reelle_par_defaut(self):
        self.programmer()
        with mock.patch('quali_formation.envois_automatiques.maintenant_paris', return_value=A_L_HEURE):
            self.assertEqual(auto.envoyer_les_envois_dus(), 1)


class PlanificateurTests(EnvoisBase):

    def test_demarre_une_seule_fois(self):
        with mock.patch.object(auto, '_demarre', auto.threading.Event()), \
                mock.patch.object(auto.threading, 'Thread') as thread:
            self.assertTrue(auto.demarrer_planificateur())
            self.assertFalse(auto.demarrer_planificateur())
        thread.assert_called_once()
        thread.return_value.start.assert_called_once()

    def test_la_boucle_continue_apres_une_erreur(self):
        demarre = auto.threading.Event()
        demarre.set()
        pauses = []

        def pause(_secondes):  # deuxième pause : le planificateur s'arrête, fin de la boucle
            pauses.append(_secondes)
            if len(pauses) == 2:
                demarre.clear()

        with mock.patch.object(auto, '_demarre', demarre), \
                mock.patch.object(auto, 'envoyer_les_envois_dus', side_effect=[RuntimeError('x'), 0]) as envoyer, \
                mock.patch.object(auto.time, 'sleep', side_effect=pause), \
                self.assertLogs('quali_formation.envois_automatiques', 'ERROR'):
            auto._boucle()
        self.assertEqual((envoyer.call_count, pauses), (2, [60, 60]))
