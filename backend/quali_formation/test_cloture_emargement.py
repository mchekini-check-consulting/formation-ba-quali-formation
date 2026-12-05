"""SCRUM-271 (1/2) : clôture de la demi-journée (RG-E19 à RG-E22). Un test par critère d'acceptation (CA1 à CA5), puis
le formateur, le commentaire d'une feuille non émargée et la sécurité. L'heure est simulée (emargement.maintenant) ;
la clôture automatique est appelée comme par la boucle de chaque minute, avec une heure donnée."""

import json

from django.core import mail
from django.test import Client

from quali_formation.emargement import cloturer_les_feuilles_dues
from quali_formation.emargement_lien import envoyer_les_rappels
from quali_formation.models import FeuilleEmargement, ModificationEmargement
from quali_formation.test_emargement import LUNDI, a
from quali_formation.test_suivi_emargement import SuiviBase
from quali_formation.tests import connecter


class ClotureBase(SuiviBase):
    def cloturer(self, confirme=None, client=None, feuille=None):
        corps = {} if confirme is None else {'confirme': confirme}
        feuille = feuille or self.matin
        return (client or self.client).post(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/cloturer',
                                            json.dumps(corps), content_type='application/json')

    def statuts(self):
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/').json()
        return {ap['id']: ap['statut'] for ap in detail['apprenants']}


class CriteresTests(ClotureBase):
    def test_ca1_cloturer_avant_l_heure_de_fin_demande_la_confirmation(self):
        self.heure(a(LUNDI, 11))
        reponse = self.cloturer()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'CONFIRMATION_REQUISE'))
        self.assertEqual(reponse.json()['detail'], 'La demi-journée n’est pas finie (12 h 30). Clôturer quand même ? '
                                                   'Les apprenants qui n’ont pas signé seront notés absents.')
        self.matin.refresh_from_db()
        self.assertIsNone(self.matin.cloturee_le)
        self.assertEqual(self.cloturer(confirme=False).json()['code'], 'CONFIRMATION_REQUISE')
        ok = self.cloturer(confirme=True)
        self.assertEqual((ok.status_code, ok.json()['statut']), (200, 'CLOTUREE'))

    def test_ca1_apres_l_heure_de_fin_un_clic_sans_confirmation_ni_signature(self):
        self.heure(a(LUNDI, 12, 35))
        reponse = self.cloturer()
        self.assertEqual((reponse.status_code, reponse.json()['statut'], reponse.json()['cloture_auto']),
                         (200, 'CLOTUREE', False))
        self.assertEqual(self.cloturer(confirme=True).json()['code'], 'DEJA_CLOTUREE')

    def test_ca2_a_la_cloture_les_non_signataires_passent_absent(self):
        self.signer_a(self.paul, 9, 4)
        self.heure(a(LUNDI, 12, 40))
        reponse = self.cloturer()
        self.assertEqual(reponse.json()['message'], 'Demi-journée clôturée. 1 absent.')
        self.assertEqual(self.statuts(), {self.paul.pk: 'PRESENT', self.ines.pk: 'ABSENT'})
        trace = ModificationEmargement.objects.get(action='CLOTURE')
        self.assertEqual((trace.precision, trace.par), ('· 1 absent', self.compte))

    def test_ca2_tout_le_monde_a_signe(self):
        self.signer_a(self.paul, 9, 4)
        self.signer_a(self.ines, 9, 5)
        self.heure(a(LUNDI, 12, 40))
        self.assertEqual(self.cloturer().json()['message'], 'Demi-journée clôturée. Tout le monde a signé.')

    def test_ca3_sans_cloture_la_feuille_se_cloture_seule_30_minutes_apres_la_fin(self):
        self.assertEqual(cloturer_les_feuilles_dues(a(LUNDI, 12, 59)), 0)
        self.assertEqual(cloturer_les_feuilles_dues(a(LUNDI, 13, 0)), 1)
        self.matin.refresh_from_db()
        self.assertEqual((self.matin.cloturee_le, self.matin.cloture_auto, self.matin.cloturee_par),
                         (a(LUNDI, 13, 0), True, None))
        self.assertEqual(self.statuts(), {self.paul.pk: 'ABSENT', self.ines.pk: 'ABSENT'})
        self.assertEqual(cloturer_les_feuilles_dues(a(LUNDI, 13, 1)), 0)  # une seule fois
        self.assertEqual(ModificationEmargement.objects.get(action='CLOTURE').precision, '(automatiquement) · 2 absents')
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/').json()
        self.assertTrue(detail['cloture_auto'])
        self.assertEqual(detail['modifications'][-1]['texte'], 'Demi-journée clôturée (automatiquement) · 2 absents')

    def test_ca3_rien_pour_une_feuille_pas_ouverte_ou_deja_cloturee_et_lendemain_rattrape(self):
        self.heure(a(LUNDI, 12, 35))
        self.cloturer()
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')  # jamais ouverte
        self.assertEqual(cloturer_les_feuilles_dues(a(LUNDI, 18, 0)), 0)
        self.assertIsNone(FeuilleEmargement.objects.get(pk=apres_midi.pk).cloturee_le)
        # Serveur arrêté la veille : rattrapée le lendemain
        mardi = self.feuille(jour=LUNDI.replace(day=8))
        self.heure(a(mardi.date, 9))
        self.assertEqual(self.lancer(mardi).status_code, 200)
        self.assertEqual(cloturer_les_feuilles_dues(a(LUNDI.replace(day=9), 8)), 1)  # le mercredi matin
        self.assertTrue(FeuilleEmargement.objects.get(pk=mardi.pk).cloture_auto)

    def test_ca4_une_feuille_jamais_ouverte_passe_non_emargee_a_l_heure_de_fin(self):
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')
        self.heure(a(LUNDI, 16, 59))
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}/').json()
        self.assertEqual(detail['statut'], 'A_LANCER')
        self.heure(a(LUNDI, 17, 0))
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}/').json()
        self.assertEqual((detail['statut'], detail['statut_libelle'], detail['commentable']),
                         ('NON_EMARGEE', 'Non émargée', True))
        # Plus de signature : ni lancement, ni QR code, ni lien
        self.assertEqual(self.lancer(apres_midi).json()['code'], 'LANCEMENT_TERMINE')
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}/qr').json()['code'],
                         'PAS_OUVERTE')
        self.assertEqual(self.envoyer(self.paul, apres_midi).json()['code'], 'PAS_EN_COURS')
        self.assertEqual(self.cloturer(feuille=apres_midi).json()['code'], 'PAS_EN_COURS')

    def test_ca5_apres_la_cloture_signer_ou_indiquer_un_depart_est_impossible(self):
        self.signer_a(self.paul, 9, 4)
        self.envoyer(self.ines)
        lien_ines = self.lien_recu('ines@exemple.fr')
        self.heure(a(LUNDI, 11))
        self.cloturer(confirme=True)
        # Signer : lien personnel et QR code
        self.assertEqual(self.signer(lien_ines).json()['detail'], 'La demi-journée est terminée.')
        self.assertEqual(self.page(lien_ines).status_code, 410)
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/qr').json()['code'],
                         'PAS_OUVERTE')
        # Départ, lien, rappel, modifications de la feuille
        self.assertEqual(self.depart(self.paul, '11:30').json()['detail'],
                         'La demi-journée est clôturée : le départ ne peut plus changer.')
        self.assertEqual(self.envoyer(self.ines).json()['code'], 'PAS_EN_COURS')
        mail.outbox.clear()
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 11, 30)), 0)
        retirer = self.client.post(
            f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.ines.pk}/retirer', '{}',
            content_type='application/json')
        self.assertEqual(retirer.json()['code'], 'FEUILLE_NON_MODIFIABLE')
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/').json()
        self.assertEqual(detail['modifiable'], {'apprenants': False, 'formateur': False, 'modele': False,
                                                'horaires': False})
        self.assertEqual(self.statuts(), {self.paul.pk: 'PRESENT', self.ines.pk: 'ABSENT'})


class FormateurEtCommentaireTests(ClotureBase):
    def test_cloture_par_l_ecran_du_formateur(self):
        url = f'/emargement/formateur/{self.chemin_formateur()}/feuilles/{self.matin.pk}/cloturer'
        self.heure(a(LUNDI, 11))
        avant = Client().post(url, '{}', content_type='application/json')
        self.assertEqual(avant.json()['code'], 'CONFIRMATION_REQUISE')
        reponse = Client().post(url, json.dumps({'confirme': True}), content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['message']), (200, 'Demi-journée clôturée. 2 absents.'))
        self.assertNotIn('modifications', reponse.json())  # l'écran du formateur ne montre pas le suivi (CA11, SCRUM-266)
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/').json()
        self.assertTrue(detail['modifications'][-1]['par'].endswith('(formateur)'))

    def test_commentaire_seulement_sur_une_feuille_non_emargee(self):
        url = f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/commentaire'
        refus = self.client.put(url, json.dumps({'commentaire': 'x'}), content_type='application/json')
        self.assertEqual(refus.json()['code'], 'COMMENTAIRE_IMPOSSIBLE')
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')
        self.heure(a(LUNDI, 17, 30))
        url = f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}/commentaire'
        reponse = self.client.put(url, json.dumps({'commentaire': ' Formateur malade, séance reportée. '}),
                                  content_type='application/json')
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.assertEqual((reponse.json()['message'], reponse.json()['commentaire'], reponse.json()['commentaire_par']),
                         ('Commentaire enregistré.', 'Formateur malade, séance reportée.', 'camille@organisme.fr'))
        trop = self.client.put(url, json.dumps({'commentaire': 'x' * 1001}), content_type='application/json')
        self.assertEqual(trop.json()['code'], 'COMMENTAIRE_TROP_LONG')
        vide = self.client.put(url, json.dumps({'commentaire': ''}), content_type='application/json')
        self.assertEqual((vide.json()['message'], vide.json()['commentaire']), ('Commentaire retiré.', ''))

    def test_droits_autre_organisme_non_connecte_et_journaux(self):
        autre = Client()
        connecter(autre, email='autre@centre.fr')
        self.assertEqual(self.cloturer(client=autre).status_code, 404)
        self.assertEqual(self.cloturer(client=Client()).status_code, 401)
        self.assertEqual(Client().post(f'/emargement/formateur/faux/feuilles/{self.matin.pk}/cloturer', '{}',
                                       content_type='application/json').status_code, 404)
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')
        self.heure(a(LUNDI, 17, 30))
        with self.assertLogs('quali_formation', level='DEBUG') as logs:
            self.client.put(f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}/commentaire',
                            json.dumps({'commentaire': 'Texte confidentiel Garnier'}), content_type='application/json')
            cloturer_les_feuilles_dues(a(LUNDI, 13, 0))
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        self.assertNotIn('confidentiel', journal)
        self.assertIn('Commentaire sur une demi-journée non émargée', journal)
        self.assertIn('Demi-journée clôturée automatiquement', journal)
