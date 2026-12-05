"""SCRUM-267 (E12), PR 2 : « Modifier horaires et lieu » d'une demi-journée (RG-E50) : contrôles du serveur, Planning
à jour, trace, message, e-mail aux apprenants de la feuille et au formateur, feuille lancée non modifiable. L'heure est
simulée (emargement.maintenant)."""

import json
from datetime import date, time

from django.core import mail
from django.test import override_settings

from quali_formation.emargement import synchroniser
from quali_formation.models import ModificationEmargement
from quali_formation.test_emargement import LUNDI, Base, a

APRES_MIDI = {'heure_debut': '14:00', 'heure_fin': '17:30', 'modalite': 'PRESENTIEL', 'salle': 'Paris, salle B'}
MESSAGE = 'Horaires ou lieu modifiés pour cette demi-journée.'


class HorairesBase(Base):
    def modifier(self, feuille, donnees=None, **autres):
        donnees = {**(donnees or {}), **autres}
        return self.client.post(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/horaires', json.dumps(donnees),
                                content_type='application/json')

    def detail(self, feuille):
        return self.client.get(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/').json()


class ControlesTests(HorairesBase):
    def test_ca8_refus_fin_avant_debut_salle_vide_lien_vide(self):
        feuille = self.feuille()
        for donnees, code in (
            ({**APRES_MIDI, 'heure_fin': '13:00'}, 'FIN_AVANT_DEBUT'),
            ({**APRES_MIDI, 'heure_fin': '14:00'}, 'FIN_AVANT_DEBUT'),
            ({**APRES_MIDI, 'heure_debut': '25h'}, 'HEURE_INVALIDE'),
            ({**APRES_MIDI, 'salle': '  '}, 'SALLE_OBLIGATOIRE'),
            ({**APRES_MIDI, 'modalite': 'DISTANCIEL', 'lien_classe_virtuelle': ''}, 'LIEN_OBLIGATOIRE'),
            ({**APRES_MIDI, 'modalite': 'MIXTE', 'lien_classe_virtuelle': 'https://visio.exemple.fr/a',
              'salle': ''}, 'SALLE_OBLIGATOIRE'),
            ({**APRES_MIDI, 'modalite': 'MIXTE'}, 'LIEN_OBLIGATOIRE'),
            ({**APRES_MIDI, 'modalite': 'DISTANCIEL', 'lien_classe_virtuelle': 'javascript:alert(1)'}, 'LIEN_INVALIDE'),
            ({**APRES_MIDI, 'modalite': 'AILLEURS'}, 'LIEU_INVALIDE'),
        ):
            with self.subTest(code=code, donnees=donnees):
                reponse = self.modifier(feuille, **donnees)
                self.assertEqual((reponse.status_code, reponse.json()['code']), (400, code))
        self.assertEqual(self.modifier(feuille, APRES_MIDI, heure_fin='13:00').json()['detail'],
                         'L’heure de fin doit être après l’heure de début.')
        feuille.refresh_from_db()
        self.assertEqual((feuille.heure_debut, feuille.horaires_modifies), (time(9, 0), False))
        self.assertFalse(ModificationEmargement.objects.exists())

    def test_rien_change(self):
        feuille = self.feuille()
        reponse = self.modifier(feuille, heure_debut='09:00', heure_fin='12:30', modalite='PRESENTIEL', salle='Lyon, salle A')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'RIEN_CHANGE'))

    def test_ca11_feuille_lancee_ni_bouton_ni_modification(self):
        self.heure(a(LUNDI, 9))
        feuille = self.feuille()
        self.assertTrue(self.detail(feuille)['modifiable']['horaires'])
        self.lancer(feuille)
        self.assertFalse(self.detail(feuille)['modifiable']['horaires'])
        reponse = self.modifier(feuille, APRES_MIDI)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'FEUILLE_NON_MODIFIABLE'))

    def test_autre_centre_404(self):
        feuille = self.feuille()
        self.client.logout()
        self.assertEqual(self.modifier(feuille, APRES_MIDI).status_code, 401)


class ModificationTests(HorairesBase):
    def test_ca9_feuille_et_planning_a_jour_message_et_trace(self):
        self.compte.prenom, self.compte.nom = 'Camille', 'Leroy'
        self.compte.save()
        feuille = self.feuille(periode='APRES_MIDI')
        reponse = self.modifier(feuille, APRES_MIDI, prevenir=False)
        self.assertEqual(reponse.status_code, 200, reponse.content)
        resultat = reponse.json()
        self.assertEqual(resultat['message'], MESSAGE)
        self.assertEqual((resultat['heure_debut'], resultat['heure_fin'], resultat['lieu'], resultat['horaires_modifies']),
                         ('14h00', '17h30', 'En salle · Paris, salle B', True))
        self.assertEqual(resultat['modifications'][0]['texte'],
                         'Horaires ou lieu modifiés pour cette demi-journée : 14h00 – 17h30 · En salle · Paris, salle B')
        self.assertEqual(resultat['modifications'][0]['par'], 'Camille Leroy')
        # Planning de la fiche session
        planning = self.client.get(f'/sessions/{self.session.pk}/').json()['demi_journees']
        lundi = [d for d in planning if d['date'] == '2026-12-07']
        self.assertEqual([(d['periode'], d['heure_debut'], d['heure_fin'], d['modifiee']) for d in lundi],
                         [('MATIN', '9h00', '12h30', False), ('APRES_MIDI', '14h00', '17h30', True)])
        self.assertEqual(lundi[1]['lieu'], 'En salle · Paris, salle B')
        # Le haut de la feuille (modèle) montre les nouveaux horaires
        self.assertIn('14h00 – 17h30', self.detail(feuille)['presentation']['avant'])

    def test_a_distance_et_en_salle_ou_a_distance(self):
        feuille = self.feuille()
        distance = self.modifier(feuille, APRES_MIDI, modalite='DISTANCIEL', salle='ignorée',
                                 lien_classe_virtuelle='https://visio.exemple.fr/salle', prevenir=False).json()
        self.assertEqual((distance['lieu'], distance['distanciel'], distance['horaires_lieu']['salle']),
                         ('À distance (classe virtuelle)', True, ''))
        mixte = self.modifier(feuille, APRES_MIDI, modalite='MIXTE', lien_classe_virtuelle='https://visio.exemple.fr/s',
                              prevenir=False).json()
        self.assertEqual(mixte['lieu'], 'En salle ou à distance · Paris, salle B')
        self.assertEqual(mixte['horaires_lieu'], {'modalite': 'MIXTE', 'salle': 'Paris, salle B',
                                                  'lien_classe_virtuelle': 'https://visio.exemple.fr/s',
                                                  'heure_debut_saisie': '14:00', 'heure_fin_saisie': '17:30'})

    def test_la_demi_journee_modifiee_garde_ses_horaires_quand_la_session_change(self):
        feuille = self.feuille()
        autre = self.feuille(periode='APRES_MIDI')
        self.modifier(feuille, APRES_MIDI, prevenir=False)
        self.session.lieu = 'Marseille'
        self.session.save()
        self.org.emargement_apres_midi_debut = time(13, 0)
        self.org.save()
        synchroniser(self.session)
        feuille.refresh_from_db()
        autre.refresh_from_db()
        self.assertEqual((feuille.heure_debut, feuille.lieu), (time(14, 0), 'Paris, salle B'))
        self.assertEqual((autre.heure_debut, autre.lieu), (time(13, 0), 'Marseille'))

    def test_les_nouveaux_horaires_servent_au_lancement(self):
        feuille = self.feuille()
        self.modifier(feuille, APRES_MIDI, prevenir=False)
        self.heure(a(LUNDI, 10))  # l'ancien horaire du matin : trop tôt désormais
        self.assertEqual(self.lancer(feuille).status_code, 400)
        self.heure(a(LUNDI, 13, 50))  # 10 minutes avant le nouveau début
        self.assertEqual(self.lancer(feuille).status_code, 200)

    def test_rien_de_personnel_dans_les_journaux(self):
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.modifier(self.feuille(), APRES_MIDI, salle='Chez Dupont, 3 rue X', prevenir=False)
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        self.assertNotIn('Dupont', journal)
        self.assertIn('Horaires ou lieu modifiés pour une demi-journée', journal)


class EmailTests(HorairesBase):
    @override_settings(ENVOI_EMAILS_ACTIF=True)
    def test_ca10_case_cochee_apprenants_de_la_feuille_et_formateur(self):
        feuille = self.feuille()
        feuille.apprenants_retires.add(self.ines)
        reponse = self.modifier(feuille, APRES_MIDI, modalite='MIXTE', lien_classe_virtuelle='https://visio.exemple.fr/s')
        self.assertEqual(reponse.json()['message'], f'{MESSAGE} 2 e-mails envoyés.')
        self.assertEqual(sorted(m.to[0] for m in mail.outbox), ['nadia@exemple.fr', 'paul@exemple.fr'])
        email = next(m for m in mail.outbox if m.to == ['paul@exemple.fr'])
        self.assertEqual(email.from_email, 'contact@centre.fr')
        self.assertEqual(email.subject, 'Changement d’horaires ou de lieu · Excel intermédiaire')
        for morceau in ('Bonjour Paul', ['lundi', '7', 'décembre', '2026'][1], 'Horaires : 14h00 – 17h30',
                        'Lieu : En salle ou à distance · Paris, salle B', 'https://visio.exemple.fr/s'):
            self.assertIn(morceau, email.body)

    @override_settings(ENVOI_EMAILS_ACTIF=True)
    def test_case_decochee_aucun_email(self):
        self.modifier(self.feuille(), APRES_MIDI, prevenir=False)
        self.assertEqual(len(mail.outbox), 0)

    @override_settings(ENVOI_EMAILS_ACTIF=True)
    def test_sans_adresse_compte_non_envoye(self):
        self.paul.email = ''
        self.paul.save()
        reponse = self.modifier(self.feuille(), APRES_MIDI)
        self.assertEqual(reponse.json()['message'],
                         f'{MESSAGE} 2 e-mails envoyés, 1 non envoyé (adresse manquante ou envoi impossible).')
        self.assertEqual(reponse.json()['emails_envoyes'], 2)

    @override_settings(ENVOI_EMAILS_ACTIF=False)
    def test_serveur_d_emails_absent(self):
        reponse = self.modifier(self.feuille(), APRES_MIDI)
        self.assertEqual(reponse.json()['message'],
                         f'{MESSAGE} 3 non envoyés (adresse manquante ou envoi impossible).')


class PlanningTests(HorairesBase):
    def test_demi_journees_de_la_session_sans_week_end(self):
        planning = self.client.get(f'/sessions/{self.session.pk}/').json()['demi_journees']
        self.assertEqual(len(planning), 12)
        self.assertEqual(planning[0], {'date': '2026-12-07', 'periode': 'MATIN', 'periode_libelle': 'Matin',
                                       'heure_debut': '9h00', 'heure_fin': '12h30', 'lieu': 'En salle · Lyon, salle A',
                                       'modifiee': False})
        self.assertNotIn(str(date(2026, 12, 12)), {d['date'] for d in planning})
