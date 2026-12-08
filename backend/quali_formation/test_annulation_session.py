"""SCRUM-32 « Annuler une session » : avertissement, annulation des envois non partis, e-mail d'annulation, plus rien
ne part, fiche en lecture seule, émargement refusé. Un test par critère d'acceptation (CA1 à CA6), puis les contrôles."""

from datetime import date, time
from unittest import mock

from django.core import mail
from django.test import override_settings

from quali_formation import emargement
from quali_formation.emargement_alertes import alerter_pas_ouvertes
from quali_formation.envois_automatiques import envois_dus
from quali_formation.models import Envoi, EnvoiDestinataire, Notification, Session
from quali_formation.notifications import creer_les_rappels
from quali_formation.plan_type import plan_type_service
from quali_formation.test_alertes_emargement import AlerteBase
from quali_formation.test_emargement import LUNDI, a
from quali_formation.test_plan_type import MAINTENANT, PlanTypeBase

BOITE = {'default': {'BACKEND': 'django.core.mail.backends.locmem.EmailBackend'}}
Statut = Envoi.Statut


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True)
class AnnulationBase(PlanTypeBase):
    def setUp(self):
        super().setUp()
        patch = mock.patch('quali_formation.annulation_session.maintenant_paris', return_value=MAINTENANT)
        patch.start()
        self.addCleanup(patch.stop)
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()
        self.janvier.formateurs.set([self.nadia])
        self.janvier.apprenants.set([self.sophie, self.paul])  # pas de particulier : le contrat est bloqué
        self.assertEqual(self.creer(self.tout()).status_code, 201)
        self.envois = {e.code_plan: e for e in self.janvier.envois.all()}

    def url(self, fin):
        return f'/sessions/{self.janvier.pk}/{fin}'

    def apercu(self):
        reponse = self.client.get(self.url('annulation'))
        self.assertEqual(reponse.status_code, 200, reponse.content)
        return reponse.json()

    def annuler(self, prevenir=False, destinataires=()):
        return self.client.post(self.url('annuler'), {'prevenir': prevenir, 'destinataires': list(destinataires)},
                                content_type='application/json')

    def statuts(self):
        return {e.code_plan: e.statut for e in Envoi.objects.filter(session=self.janvier, annulation_session=False)}


class CriteresTests(AnnulationBase):
    def test_avertissement_nombre_d_envois_non_partis_et_destinataires(self):
        Envoi.objects.filter(pk=self.envois['PROGRAMME'].pk).update(statut=Statut.ENVOYE)
        apercu = self.apercu()
        self.assertEqual((apercu['annulable'], apercu['motif'], apercu['envois']), (True, '', len(self.envois) - 1))
        self.assertEqual([a['nom'] for a in apercu['destinataires']['apprenants']], ['Paul Durand', 'Sophie Leroy'])
        self.assertEqual(apercu['destinataires']['entreprises'], [
            {'id': self.leroy.pk, 'nom': 'Atelier Leroy', 'email': 'rh@leroy.fr'},
            {'id': self.durand.pk, 'nom': 'Société Durand', 'email': ''}])
        self.assertEqual(apercu['destinataires']['formateurs'],
                         [{'id': self.nadia.pk, 'nom': 'Nadia Haddad', 'email': 'nadia@exemple.fr'}])

    def test_ca1_retour_rien_n_est_annule(self):
        self.apercu()  # ouvrir l'avertissement ne change rien
        self.janvier.refresh_from_db()
        self.assertEqual(self.janvier.statut, Session.Statut.PREVUE)
        self.assertNotIn(Statut.ANNULE, self.statuts().values())

    def test_ca2_session_annulee_et_tous_ses_envois_non_partis_annules(self):
        programme, convention = self.envois['PROGRAMME'], self.envois['CONTRAT']
        Envoi.objects.filter(pk=programme.pk).update(statut=Statut.ENVOYE)
        Envoi.objects.filter(pk=self.envois['DEVIS'].pk).update(statut=Statut.NON_ENVOYE, motif_non_envoi='Refus')
        self.assertTrue(convention.motif_blocage)  # bloqué (aucun particulier)
        rappel = Notification.objects.create(utilisateur=self.compte, envoi=self.envois['CONVOCATION'], type='VEILLE',
                                             echeance=MAINTENANT, texte='Rappel', date=MAINTENANT)
        reponse = self.annuler()
        self.assertEqual(reponse.status_code, 200, reponse.content)
        corps = reponse.json()
        self.assertEqual((corps['annules'], corps['email']), (len(self.envois) - 1, None))
        self.assertEqual((corps['session']['statut'], corps['session']['date_annulation']), ('ANNULEE', '2026-11-28'))
        statuts = self.statuts()
        self.assertEqual(statuts.pop('PROGRAMME'), Statut.ENVOYE)  # déjà parti : reste dans l'historique
        self.assertEqual(set(statuts.values()), {Statut.ANNULE})
        self.assertFalse(Notification.objects.filter(pk=rappel.pk).exists())
        self.assertEqual(len(mail.outbox), 0)

    def test_ca3_a_la_date_d_un_envoi_annule_rien_ne_part_aucun_rappel(self):
        self.annuler()
        Envoi.objects.filter(session=self.janvier).update(date_envoi=date(2026, 11, 28), heure_envoi=time(9, 0))
        for envoi in self.janvier.envois.all():
            envoi.elements.get_or_create(type='DOCUMENT', reference='CONVOCATION', defaults={'nom': 'Convocation'})
        self.assertFalse(envois_dus(MAINTENANT).filter(session=self.janvier).exists())
        with mock.patch('quali_formation.notifications.maintenant_paris', return_value=MAINTENANT):
            self.assertEqual(creer_les_rappels(MAINTENANT), 0)
        self.janvier.apprenants.add(self.thomas)  # un particulier arrive : le contrat annulé ne se débloque pas
        self.assertEqual(plan_type_service.debloquer(self.janvier), 0)
        self.assertEqual(plan_type_service.debloquer_tous(), 0)

    def test_ca4_session_commencee_annulation_impossible(self):
        Session.objects.filter(pk=self.janvier.pk).update(date_debut=date(2026, 11, 28))
        apercu = self.apercu()
        self.assertEqual((apercu['annulable'], apercu['motif']), (False, 'Impossible : la session a commencé.'))
        reponse = self.annuler()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'SESSION_COMMENCEE'))
        self.assertNotIn(Statut.ANNULE, self.statuts().values())
        Session.objects.filter(pk=self.janvier.pk).update(date_debut=date(2026, 11, 29))  # demain : possible
        self.assertTrue(self.apercu()['annulable'])

    def test_ca5_session_annulee_en_lecture_seule(self):
        self.annuler()
        fiche = self.client.get(f'/sessions/{self.janvier.pk}/')
        self.assertEqual((fiche.status_code, fiche.json()['statut']), (200, 'ANNULEE'))
        envois = self.client.get(self.url('envois/')).json()['envois']
        self.assertEqual(len(envois), len(self.envois))
        modifications = [
            ('put', '', {'date_debut': '2027-02-01'}), ('post', 'apprenants/', {'apprenants': [self.thomas.pk]}),
            ('delete', f'apprenants/{self.sophie.pk}/', None), ('post', 'envois/', {}),
            ('post', f'envois/{self.envois["DEVIS"].pk}/envoyer', {}),
            ('post', f'envois/{self.envois["DEVIS"].pk}/renvoyer', {}),
            ('delete', f'envois/{self.envois["DEVIS"].pk}/', None), ('post', 'plan/', {'lignes': []}),
            ('post', 'emargement/1/lancer', {}), ('post', 'annuler', {}),
        ]
        for methode, fin, corps in modifications:
            reponse = getattr(self.client, methode)(self.url(fin), corps, content_type='application/json')
            self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'SESSION_ANNULEE'), (methode, fin))
        self.assertEqual(self.client.get(self.url('annulation')).json()['motif'], 'Cette session est déjà annulée.')
        # Fenêtre « Destinataires » d'un envoi annulé : « Annulé » pour chaque destinataire (KO qualif session 33)
        convocation = self.envois['CONVOCATION']
        lignes = self.client.get(self.url(f'envois/{convocation.pk}/destinataires/')).json()
        self.assertEqual(lignes['envoi']['statut'], 'ANNULE')
        self.assertTrue(lignes['destinataires'])
        self.assertEqual({d['etat'] for d in lignes['destinataires']}, {'ANNULE'})

    def test_ca6_seuls_les_destinataires_coches_recoivent_l_e_mail(self):
        reponse = self.annuler(True, [{'categorie': 'APPRENANT', 'id': self.sophie.pk},
                                      {'categorie': 'ENTREPRISE', 'id': self.leroy.pk},
                                      {'categorie': 'FORMATEUR', 'id': self.nadia.pk}])
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.assertEqual(reponse.json()['email'], {'envoyes': 3, 'echecs': 0, 'motif': ''})
        par_adresse = {m.to[0]: m for m in mail.outbox}
        self.assertEqual(set(par_adresse), {'sophie@exemple.fr', 'rh@leroy.fr', 'nadia@exemple.fr'})
        sophie = par_adresse['sophie@exemple.fr']
        self.assertEqual((sophie.subject, sophie.from_email, sophie.reply_to),
                         ('Annulation de la session Excel avancé du 18/01/2027 au 20/01/2027', 'contact@centre.fr',
                          ['contact@centre.fr']))
        self.assertEqual(sophie.body, (
            'Bonjour Sophie,\n\nNous vous informons que la session de formation « Excel avancé » prévue du 18/01/2027 '
            'au 20/01/2027 est annulée.\n\nNous restons à votre disposition pour toute question.\n\nCordialement,\n'
            f'{self.compte.organisme.raison_sociale}'))
        self.assertTrue(par_adresse['rh@leroy.fr'].body.startswith('Bonjour,\n'))  # entreprise : pas de prénom
        self.assertTrue(par_adresse['nadia@exemple.fr'].body.startswith('Bonjour Nadia,\n'))
        # Historique des envois de la session : « Annulation de la session », envoyé, état de chaque destinataire
        annonce = Envoi.objects.get(session=self.janvier, annulation_session=True)
        self.assertEqual((annonce.nom_plan, annonce.statut), ('Annulation de la session', Statut.ENVOYE))
        self.assertEqual({d.statut for d in annonce.destinataires.all()}, {EnvoiDestinataire.Statut.ENVOYE})
        donnees = self.client.get(self.url('envois/')).json()['envois']
        self.assertTrue(next(e for e in donnees if e['id'] == annonce.pk)['annulation_session'])

    def test_ca6_case_decochee_aucun_e_mail(self):
        self.annuler(False, [{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.assertEqual(len(mail.outbox), 0)
        self.assertFalse(Envoi.objects.filter(annulation_session=True).exists())


class EmailTests(AnnulationBase):
    def test_destinataire_sans_adresse_en_echec(self):
        reponse = self.annuler(True, [{'categorie': 'APPRENANT', 'id': self.paul.pk},
                                      {'categorie': 'ENTREPRISE', 'id': self.durand.pk}])
        self.assertEqual(reponse.json()['email'], {'envoyes': 1, 'echecs': 1, 'motif': ''})
        annonce = Envoi.objects.get(annulation_session=True)
        echec = annonce.destinataires.get(entreprise=self.durand)
        self.assertEqual((echec.statut, echec.motif_echec), (EnvoiDestinataire.Statut.ECHEC, 'Aucune adresse e-mail'))
        self.assertTrue(Notification.objects.filter(envoi=annonce, type='ECHEC').exists())  # SCRUM-208

    def test_adresse_du_centre_absente_non_envoye(self):
        org = self.compte.organisme
        org.email_envoi = ''
        org.save()
        reponse = self.annuler(True, [{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.assertEqual(reponse.status_code, 200)
        motif = 'Adresse e-mail du centre non renseignée dans Paramètres.'
        self.assertEqual(reponse.json()['email'], {'envoyes': 0, 'echecs': 0, 'motif': motif})
        annonce = Envoi.objects.get(annulation_session=True)
        self.assertEqual((annonce.statut, annonce.motif_non_envoi), (Statut.NON_ENVOYE, motif))
        self.janvier.refresh_from_db()
        self.assertEqual(self.janvier.statut, Session.Statut.ANNULEE)  # la session est annulée quand même

    @override_settings(ENVOI_EMAILS_ACTIF=False)
    def test_serveur_d_e_mails_absent_non_envoye(self):
        reponse = self.annuler(True, [{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.assertEqual(reponse.json()['email']['motif'], 'Serveur d’envoi des e-mails non configuré.')

    def test_serveur_qui_refuse(self):
        with mock.patch('quali_formation.envois_automatiques._expedier_tous', side_effect=OSError):
            reponse = self.annuler(True, [{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.assertEqual(reponse.json()['email']['motif'], 'Le serveur d’e-mails n’a pas accepté l’envoi.')

    def test_controles(self):
        reponse = self.annuler(True, [])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'AUCUN_DESTINATAIRE'))
        reponse = self.annuler(True, [{'categorie': 'APPRENANT', 'id': self.thomas.pk}])  # pas inscrit
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DESTINATAIRE_INCONNU'))
        self.assertEqual(self.annuler(True, [{'categorie': 'AUTRE', 'id': 1}]).status_code, 400)
        self.assertEqual(self.client.get('/sessions/999999/annulation').status_code, 404)
        self.assertEqual(self.client.post('/sessions/999999/annuler', {}, content_type='application/json').status_code,
                         404)
        self.janvier.refresh_from_db()
        self.assertEqual(self.janvier.statut, Session.Statut.PREVUE)  # rien n'est modifié
        # Doublon dans la liste : un seul e-mail
        self.annuler(True, [{'categorie': 'APPRENANT', 'id': self.sophie.pk}] * 2)
        self.assertEqual(len(mail.outbox), 1)

    def test_deja_annulee_pendant_la_confirmation(self):
        with mock.patch('quali_formation.annulation_session.motif_refus', return_value=''):
            Session.objects.filter(pk=self.janvier.pk).update(statut=Session.Statut.ANNULEE)
            reponse = self.annuler()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'SESSION_ANNULEE'))


class EmargementTests(AlerteBase):
    """Points d'entrée de l'émargement (logique de l'émargement inchangée)."""

    def test_lien_du_formateur_refuse_et_pas_d_alerte_feuille_pas_ouverte(self):
        self.heure(a(LUNDI, 13, 0))
        self.feuille(periode='APRES_MIDI')  # début 13 h 30, jamais ouverte
        lien = emargement.lien_formateur(self.session, self.nadia)
        self.assertEqual(self.client.get(f'/emargement/formateur/{lien}/').status_code, 200)
        Session.objects.filter(pk=self.session.pk).update(statut=Session.Statut.ANNULEE)
        reponse = self.client.get(f'/emargement/formateur/{lien}/')
        self.assertEqual(reponse.status_code, 409)
        self.assertEqual(reponse.json(), {'code': 'SESSION_ANNULEE',
                                          'detail': 'Cette session a été annulée : l’émargement n’est plus disponible.'})
        self.assertEqual(self.client.get('/emargement/formateur/illisible/').json()['code'], 'LIEN_INVALIDE')
        self.assertEqual(alerter_pas_ouvertes(a(LUNDI, 13, 45)), 0)

