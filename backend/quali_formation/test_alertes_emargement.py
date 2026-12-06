"""SCRUM-273 (E9) : alertes au gestionnaire (RG-E30) et option « Prévenir l'entreprise » (RG-E31). Un test par critère
d'acceptation (CA1 à CA5), puis les destinataires, les doublons, les notifications d'envoi inchangées et les journaux.
L'heure est simulée (emargement.maintenant) ; la boucle de chaque minute est appelée avec une heure donnée."""

import json
from datetime import time

from django.core import mail
from django.db import IntegrityError, transaction
from django.test import Client

from quali_formation.emargement import cloturer_les_feuilles_dues
from quali_formation.emargement_alertes import alerter_pas_ouvertes, nombre_absences
from quali_formation.models import Entreprise, Envoi, Notification, Utilisateur
from quali_formation.test_cloture_emargement import ClotureBase
from quali_formation.test_emargement import LUNDI, a
from quali_formation.tests import connecter


class AlerteBase(ClotureBase):
    def cloche(self, client=None):
        reponse = (client or self.client).get('/notifications/')
        self.assertEqual(reponse.status_code, 200)
        return reponse.json()['notifications']

    def cloturer_a(self, heure, minute, feuille=None):
        self.heure(a(LUNDI, heure, minute))
        reponse = self.cloturer(confirme=True, feuille=feuille)
        self.assertEqual(reponse.status_code, 200, reponse.content)

    def apres_midi_ouverte(self):
        self.heure(a(LUNDI, 13, 30))
        feuille = self.feuille(periode='APRES_MIDI')
        self.assertEqual(self.lancer(feuille).status_code, 200)
        return feuille


class CriteresTests(AlerteBase):
    def test_ca1_feuille_non_ouverte_15_minutes_apres_le_debut(self):
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')  # début 13 h 30, jamais ouverte
        self.assertEqual(alerter_pas_ouvertes(a(LUNDI, 13, 44)), 0)
        self.assertEqual(alerter_pas_ouvertes(a(LUNDI, 13, 45)), 1)
        self.assertEqual(alerter_pas_ouvertes(a(LUNDI, 13, 46)), 0)  # une seule fois
        [alerte] = self.cloche()
        self.assertEqual(alerte['texte'], 'Demi-journée pas ouverte · 07/12 après-midi (13h30) · Excel intermédiaire')
        self.assertEqual(alerte['lien'], f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}')
        self.assertFalse(alerte['lue'])
        # Le matin, ouvert à 9 h 00 : pas d'alerte
        self.assertFalse(Notification.objects.filter(feuille=self.matin).exists())

    def test_ca2_une_cloture_automatique_cree_une_alerte(self):
        self.signer_a(self.paul, 9, 4)
        cloturer_les_feuilles_dues(a(LUNDI, 13, 0))
        alertes = {n['texte']: n for n in self.cloche()}
        cle = 'Clôture automatique · 07/12 matin · Excel intermédiaire · 1 absent'
        self.assertIn(cle, alertes)
        self.assertEqual(alertes[cle]['lien'], f'/sessions/{self.session.pk}/emargement/{self.matin.pk}')
        cloturer_les_feuilles_dues(a(LUNDI, 13, 5))
        self.assertEqual(Notification.objects.filter(type='CLOTURE_AUTO').count(), 1)

    def test_ca2_cloture_manuelle_pas_d_alerte_de_cloture(self):
        self.signer_a(self.paul, 9, 4)
        self.signer_a(self.ines, 9, 5)
        self.cloturer_a(12, 40)
        self.assertFalse(Notification.objects.filter(type='CLOTURE_AUTO').exists())

    def test_ca3_seuil_d_absences_atteint_une_seule_fois_par_seuil(self):
        self.signer_a(self.paul, 9, 4)
        self.cloturer_a(12, 40)  # Inès : 1 absence (seuil 2 par défaut)
        self.assertFalse(Notification.objects.filter(type='ABSENCES').exists())
        apres_midi = self.apres_midi_ouverte()
        self.cloturer_a(17, 10, apres_midi)  # Inès : 2 absences ; Paul : 1
        [alerte] = [n for n in self.cloche() if 'absence' in n['texte']]
        self.assertEqual(alerte['texte'], 'Inès Moreau : 2 demi-journées d’absence · Excel intermédiaire')
        self.assertEqual(alerte['lien'], f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}')
        # 3e absence : pas de nouvelle alerte pour le même seuil
        self.heure(a(LUNDI.replace(day=8), 8, 50))
        mardi = self.feuille(jour=LUNDI.replace(day=8))
        self.assertEqual(self.lancer(mardi).status_code, 200)
        self.heure(a(LUNDI.replace(day=8), 12, 40))
        self.cloturer(confirme=True, feuille=mardi)
        self.assertEqual(Notification.objects.filter(type='ABSENCES', cle__contains=f':{self.ines.pk}:').count(), 1)
        self.assertEqual(Notification.objects.filter(type='ABSENCES', cle__contains=f':{self.paul.pk}:').count(), 1)

    def test_ca3_seuil_regle_et_nouveau_seuil(self):
        self.org.emargement_alerte_absences = 1
        self.org.save()
        self.signer_a(self.paul, 9, 4)
        self.cloturer_a(12, 40)
        self.assertEqual([n['texte'] for n in self.cloche() if 'absence' in n['texte']],
                         ['Inès Moreau : 1 demi-journée d’absence · Excel intermédiaire'])
        self.org.emargement_alerte_absences = 2
        self.org.save()
        apres_midi = self.apres_midi_ouverte()
        self.cloturer_a(17, 10, apres_midi)
        textes = [n['texte'] for n in self.cloche() if 'absence' in n['texte']]
        self.assertIn('Inès Moreau : 2 demi-journées d’absence · Excel intermédiaire', textes)  # nouveau seuil

    def test_ca3_retire_et_non_emargee_ne_comptent_pas(self):
        self.org.emargement_alerte_absences = 1
        self.org.save()
        self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.ines.pk}/retirer', '{}',
                         content_type='application/json')
        self.signer_a(self.paul, 9, 4)
        self.cloturer_a(12, 40)
        self.heure(a(LUNDI, 17, 30))  # l'après-midi jamais ouvert : non émargée
        self.assertEqual(nombre_absences(self.session, self.ines), 0)
        self.assertEqual(nombre_absences(self.session, self.paul), 0)
        self.assertFalse(Notification.objects.filter(type='ABSENCES').exists())

    def test_ca4_dans_la_cloche_avec_le_lien_vers_la_feuille_jamais_un_autre_organisme(self):
        cloturer_les_feuilles_dues(a(LUNDI, 13, 0))
        self.assertTrue(all(n['lien'] == f'/sessions/{self.session.pk}/emargement/{self.matin.pk}' for n in self.cloche()))
        autre = Client()
        connecter(autre, email='autre@centre.fr')
        self.assertEqual(self.cloche(autre), [])
        # Marquer lue : la pastille baisse
        alerte = self.cloche()[0]
        self.client.post(f'/notifications/{alerte["id"]}/lue')
        self.assertEqual(self.client.get('/notifications/').json()['non_lues'], len(self.cloche()) - 1)

    def test_ca5_option_activee_l_entreprise_recoit_ses_absents(self):
        cobalt = Entreprise.objects.create(organisme=self.org, raison_sociale='Cobalt Industrie', siret='98765432100021',
                                           interlocuteur_prenom='Julie', interlocuteur_email='julie@cobalt.fr')
        self.ines.entreprise_cliente = cobalt
        self.ines.save()
        self.org.emargement_prevenir_entreprise = True
        self.org.save()
        mail.outbox.clear()
        self.cloturer_a(12, 40)  # Paul (particulier) et Inès (Cobalt) absents
        [email] = mail.outbox
        self.assertEqual((email.to, email.from_email), (['julie@cobalt.fr'], 'contact@centre.fr'))
        self.assertEqual(email.subject, 'Absences · Excel intermédiaire · 07/12/2026 matin')
        self.assertIn('Bonjour Julie,', email.body)
        self.assertIn('Voici les absents de Cobalt Industrie', email.body)
        self.assertIn('- Inès Moreau', email.body)
        self.assertNotIn('Paul Garnier', email.body)

    def test_ca5_option_desactivee_aucun_email(self):
        cobalt = Entreprise.objects.create(organisme=self.org, raison_sociale='Cobalt', siret='98765432100021',
                                           interlocuteur_email='julie@cobalt.fr')
        self.ines.entreprise_cliente = cobalt
        self.ines.save()
        mail.outbox.clear()
        self.cloturer_a(12, 40)
        self.assertEqual(mail.outbox, [])

    def test_ca5_rien_sans_absent_de_l_entreprise_ni_sans_email(self):
        sans_email = Entreprise.objects.create(organisme=self.org, raison_sociale='Sans Mail', siret='98765432100022')
        cobalt = Entreprise.objects.create(organisme=self.org, raison_sociale='Cobalt', siret='98765432100021',
                                           interlocuteur_email='julie@cobalt.fr')
        self.ines.entreprise_cliente = sans_email
        self.ines.save()
        self.paul.entreprise_cliente = cobalt
        self.paul.save()
        self.org.emargement_prevenir_entreprise = True
        self.org.save()
        self.signer_a(self.paul, 9, 4)  # Cobalt : pas d'absent
        mail.outbox.clear()
        self.cloturer_a(12, 40)
        self.assertEqual(mail.outbox, [])


class DestinatairesEtDoublonsTests(AlerteBase):
    def test_seuls_les_gestionnaires_de_l_organisme_recoivent(self):
        simple = Utilisateur.objects.create(email='simple@centre.fr', mot_de_passe='x', cgu_acceptees_le=a(LUNDI, 8), organisme=self.org,
                                            role=Utilisateur.Role.UTILISATEUR)
        second = Utilisateur.objects.create(email='second@centre.fr', mot_de_passe='x', cgu_acceptees_le=a(LUNDI, 8), organisme=self.org,
                                            role=Utilisateur.Role.GESTIONNAIRE)
        cloturer_les_feuilles_dues(a(LUNDI, 13, 0))
        recus = set(Notification.objects.filter(type='CLOTURE_AUTO').values_list('utilisateur', flat=True))
        self.assertEqual(recus, {self.compte.pk, second.pk})
        self.assertNotIn(simple.pk, recus)

    def test_la_base_refuse_une_alerte_en_double(self):
        cloturer_les_feuilles_dues(a(LUNDI, 13, 0))
        alerte = Notification.objects.get(type='CLOTURE_AUTO')
        with self.assertRaises(IntegrityError), transaction.atomic():
            Notification.objects.create(utilisateur=self.compte, feuille=self.matin, type='CLOTURE_AUTO', cle=alerte.cle,
                                        texte='x', echeance=alerte.date, date=alerte.date)

    def test_notifications_d_envoi_inchangees(self):
        """Les notifications d'envoi (SCRUM-203, 208) gardent leur session, sans lien de feuille."""
        envoi = Envoi.objects.create(session=self.session, mode=Envoi.Mode.RAPPEL, date_envoi=LUNDI, heure_envoi=time(9),
                                     cree_par=self.compte)
        Notification.objects.create(utilisateur=self.compte, envoi=envoi, type='ECHEC', echeance=a(LUNDI, 9),
                                    date=a(LUNDI, 9), texte='1 échec d’envoi')
        [notification] = [n for n in self.cloche() if n['texte'] == '1 échec d’envoi']
        self.assertEqual((notification['session'], notification['lien']), (self.session.pk, None))

    def test_pas_de_donnees_personnelles_dans_les_journaux(self):
        cobalt = Entreprise.objects.create(organisme=self.org, raison_sociale='Cobalt', siret='98765432100021',
                                           interlocuteur_email='julie@cobalt.fr')
        self.ines.entreprise_cliente = cobalt
        self.ines.save()
        self.org.emargement_prevenir_entreprise = True
        self.org.save()
        with self.assertLogs('quali_formation', level='DEBUG') as logs:
            cloturer_les_feuilles_dues(a(LUNDI, 13, 0))
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        for secret in ('Moreau', 'julie@cobalt.fr', 'Cobalt'):
            self.assertNotIn(secret, journal)
        self.assertIn('Alertes d', journal)
