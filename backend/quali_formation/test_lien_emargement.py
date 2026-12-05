"""SCRUM-269 (E5) : lien personnel de secours et rappel automatique (RG-E13, RG-E14, RG-E41, RG-E42). Un test par
critère d'acceptation (CA1 à CA6), puis à distance, apprenant sans e-mail, sécurité. L'heure est simulée
(emargement.maintenant) ; le rappel est appelé comme par la boucle de chaque minute, avec une heure donnée."""

import json
import re
from unittest import mock

from django.core import mail, signing
from django.test import Client

from quali_formation.emargement_lien import SEL_LIEN, envoyer_les_rappels
from quali_formation.models import (
    Apprenant,
    LienEmargement,
    Session,
    SignatureApprenant,
)
from quali_formation.test_emargement import CLE, LUNDI, SIGNATURE, Base, a
from quali_formation.test_signature_apprenant import IPHONE, Telephone
from quali_formation.tests import connecter

LIEN = re.compile(r'https://ecran\.test/emargement/lien/(\S+)')


class LienBase(Base):
    def setUp(self):
        super().setUp()
        self.heure(a(LUNDI, 9))
        self.matin = self.feuille()

    def ouvrir_matin(self):
        reponse = self.lancer(self.matin)
        self.assertEqual(reponse.status_code, 200, reponse.content)
        return reponse.json()

    def envoyer(self, apprenant, feuille=None):
        feuille = feuille or self.matin
        return self.client.post(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/apprenants/{apprenant.pk}/lien')

    def lien_recu(self, adresse):
        """Le lien du dernier e-mail reçu à cette adresse."""
        email = [m for m in mail.outbox if m.to == [adresse]][-1]
        return LIEN.search(email.body).group(1)

    @staticmethod
    def telephone():
        return Client(HTTP_USER_AGENT=IPHONE, HTTP_X_FORWARDED_FOR='203.0.113.9')

    def page(self, lien, client=None):
        return (client or Client()).get(f'/emargement/lien/{lien}/')

    def signer(self, lien, signature=SIGNATURE, client=None):
        return (client or self.telephone()).post(f'/emargement/lien/{lien}/signer', json.dumps({'signature': signature}),
                                                 content_type='application/json')

    def ligne(self, apprenant, feuille=None):
        feuille = feuille or self.matin
        detail = self.client.get(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/').json()
        return next(ap for ap in detail['apprenants'] if ap['id'] == apprenant.pk)


class CriteresTests(LienBase):
    def test_ca1_envoyer_le_lien_seulement_sur_une_feuille_en_cours(self):
        refus = self.envoyer(self.paul)
        self.assertEqual((refus.status_code, refus.json()['code']), (400, 'PAS_EN_COURS'))
        self.assertEqual(mail.outbox, [])
        self.ouvrir_matin()
        mail.outbox.clear()
        reponse = self.envoyer(self.paul)
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.assertEqual(reponse.json()['message'], 'Lien personnel envoyé à Paul Garnier.')
        self.assertEqual(mail.outbox[0].to, ['paul@exemple.fr'])
        self.assertEqual(mail.outbox[0].from_email, 'contact@centre.fr')
        self.assertTrue(self.ligne(self.paul)['lien_envoye'])
        self.assertFalse(self.ligne(self.ines)['lien_envoye'])
        # Clôturée : plus d'envoi
        self.matin.refresh_from_db()
        self.matin.cloturee_le = a(LUNDI, 10)
        self.matin.save()
        self.assertEqual(self.envoyer(self.ines).json()['code'], 'PAS_EN_COURS')

    def test_ca1_depuis_l_ecran_du_formateur(self):
        self.ouvrir_matin()
        mail.outbox.clear()
        self.matin.refresh_from_db()
        formateur = self.matin.formateur
        lien_formateur = self.client.get(f'/sessions/{self.session.pk}/formateurs/{formateur.pk}/lien').json()['chemin']
        reponse = Client().post(f'/emargement/formateur/{lien_formateur.rsplit("/", 1)[-1]}/feuilles/{self.matin.pk}'
                                f'/apprenants/{self.ines.pk}/lien')
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.assertEqual(reponse.json()['message'], 'Lien personnel envoyé à Inès Moreau.')
        self.assertEqual(mail.outbox[0].to, ['ines@exemple.fr'])

    def test_ca2_le_lien_ouvre_la_signature_au_nom_de_l_apprenant_sans_code(self):
        self.ouvrir_matin()
        self.envoyer(self.paul)
        lien = self.lien_recu('paul@exemple.fr')
        page = self.page(lien)
        self.assertEqual(page.status_code, 200)
        self.assertEqual((page.json()['etape'], page.json()['prenom']), ('SIGNER', 'Paul'))
        self.assertNotIn('apprenants', page.json())
        # Sans code ni cookie, depuis n'importe quel appareil
        self.heure(a(LUNDI, 9, 4))
        reponse = self.signer(lien)
        self.assertEqual((reponse.status_code, reponse.json()['etape'], reponse.json()['signe_a']), (200, 'SIGNE', '9h04'))
        self.assertEqual(len(mail.outbox), 1)  # aucun code envoyé

    def test_ca2_une_seule_fois_et_signature_vide_refusee(self):
        self.ouvrir_matin()
        self.envoyer(self.paul)
        lien = self.lien_recu('paul@exemple.fr')
        self.assertEqual(self.signer(lien, signature='').json()['code'], 'SIGNATURE_VIDE')
        self.heure(a(LUNDI, 9, 4))
        self.signer(lien)
        self.assertEqual(self.page(lien).json()['etape'], 'DEJA_SIGNE')
        deuxieme = self.signer(lien)
        self.assertEqual((deuxieme.status_code, deuxieme.json()['detail']), (409, 'Vous avez déjà signé à 9 h 04.'))
        # Plus de bouton : déjà signé
        self.assertEqual(self.envoyer(self.paul).json()['code'], 'DEJA_SIGNE')

    def test_ca3_lien_refuse_avant_l_ouverture_et_apres_l_heure_de_fin(self):
        jeton = signing.dumps({'f': self.matin.pk, 'a': self.paul.pk}, key=CLE, salt=SEL_LIEN)
        avant = self.page(jeton)
        self.assertEqual((avant.status_code, avant.json()['detail']), (409, 'Cette demi-journée n’est pas encore ouverte.'))
        self.ouvrir_matin()
        self.envoyer(self.paul)
        lien = self.lien_recu('paul@exemple.fr')
        self.heure(a(LUNDI, 12, 30))
        apres = self.page(lien)
        self.assertEqual((apres.status_code, apres.json()['detail']), (410, 'La demi-journée est terminée.'))
        self.assertEqual(self.signer(lien).json()['code'], 'TERMINEE')
        self.assertEqual(self.envoyer(self.ines).json()['code'], 'TERMINEE')

    def test_ca4_rappel_au_delai_regle_seulement_aux_non_signes(self):
        self.ouvrir_matin()
        mail.outbox.clear()
        self.envoyer(self.paul)
        self.signer(self.lien_recu('paul@exemple.fr'))
        mail.outbox.clear()
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 9, 9)), 0)  # 10 minutes par défaut
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 9, 10)), 1)
        self.assertEqual([m.to for m in mail.outbox], [['ines@exemple.fr']])
        self.assertTrue(mail.outbox[0].subject.startswith('Rappel : signez votre présence'))
        self.assertIn('Vous n’avez pas encore signé votre présence', mail.outbox[0].body)
        self.assertTrue(LIEN.search(mail.outbox[0].body))
        # Une seule fois par apprenant et par feuille
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 9, 11)), 0)
        self.assertEqual(LienEmargement.objects.filter(motif='RAPPEL').count(), 1)

    def test_ca4_rappel_meme_apres_un_lien_envoye_et_delai_regle(self):
        self.org.emargement_rappel_minutes = 5
        self.org.save()
        self.ouvrir_matin()
        self.envoyer(self.paul)
        mail.outbox.clear()
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 9, 5)), 2)
        self.assertEqual(sorted(m.to[0] for m in mail.outbox), ['ines@exemple.fr', 'paul@exemple.fr'])

    def test_ca4_rien_si_le_rappel_est_desactive(self):
        self.org.emargement_rappel_minutes = 0
        self.org.save()
        self.ouvrir_matin()
        mail.outbox.clear()
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 9, 30)), 0)
        self.assertEqual(mail.outbox, [])

    def test_ca4_rien_si_la_feuille_n_est_pas_ouverte_ni_apres_la_fin_ni_pour_un_retire(self):
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 9, 10)), 0)  # pas ouverte
        self.ouvrir_matin()
        self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.ines.pk}/retirer', '{}',
                         content_type='application/json')
        mail.outbox.clear()
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 12, 30)), 0)  # heure de fin passée
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 9, 10)), 1)
        self.assertEqual([m.to for m in mail.outbox], [['paul@exemple.fr']])

    def test_ca5_a_distance_chaque_apprenant_recoit_son_lien_des_le_lancement(self):
        Session.objects.filter(pk=self.session.pk).update(modalite=Session.Modalite.DISTANCIEL)
        self.matin = self.feuille()
        mail.outbox.clear()
        reponse = self.ouvrir_matin()
        self.assertEqual(reponse['message'], 'Demi-journée à distance : lien personnel envoyé par e-mail à 2 apprenants.')
        self.assertEqual(sorted(m.to[0] for m in mail.outbox), ['ines@exemple.fr', 'paul@exemple.fr'])
        self.assertTrue(all(LIEN.search(m.body) for m in mail.outbox))
        self.assertEqual(set(LienEmargement.objects.values_list('motif', flat=True)), {'DISTANCE'})
        # Ajouté sur la feuille déjà ouverte : il reçoit son lien
        lea = Apprenant.objects.create(organisme=self.org, prenom='Léa', nom='Roux', email='lea@exemple.fr')
        ajout = self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/',
                                 json.dumps({'apprenant': lea.pk}), content_type='application/json')
        self.assertIn('Son lien personnel lui a été envoyé par e-mail.', ajout.json()['message'])
        self.assertEqual(mail.outbox[-1].to, ['lea@exemple.fr'])

    def test_ca5_lieu_change_pour_la_demi_journee_et_mixte_sans_envoi_automatique(self):
        reponse = self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/horaires',
                                   json.dumps({'heure_debut': '09:00', 'heure_fin': '12:30', 'modalite': 'DISTANCIEL',
                                               'lien_classe_virtuelle': 'https://visio.exemple.fr/s', 'prevenir': False}),
                                   content_type='application/json')
        self.assertEqual(reponse.status_code, 200, reponse.content)
        mail.outbox.clear()
        self.assertIn('lien personnel envoyé', self.ouvrir_matin()['message'])
        self.assertEqual(len(mail.outbox), 2)
        # Mixte (RG-E42) : une seule feuille, rien d'automatique
        self.heure(a(LUNDI, 14))
        apres_midi = self.feuille(periode='APRES_MIDI')
        apres_midi.modalite = Session.Modalite.MIXTE
        apres_midi.horaires_modifies = True
        apres_midi.save()
        mail.outbox.clear()
        self.assertNotIn('message', self.lancer(apres_midi).json())
        self.assertEqual(mail.outbox, [])
        self.assertEqual(self.envoyer(self.paul, apres_midi).status_code, 200)

    def test_ca6_la_preuve_indique_le_mode_lien(self):
        self.ouvrir_matin()
        self.envoyer(self.paul)
        self.heure(a(LUNDI, 9, 4))
        self.signer(self.lien_recu('paul@exemple.fr'))
        preuve = SignatureApprenant.objects.get()
        self.assertEqual((preuve.apprenant, preuve.get_mode_display()), (self.paul, 'Lien personnel'))
        self.assertEqual((preuve.signee_le, preuve.appareil, preuve.adresse_ip), (a(LUNDI, 9, 4), 'iOS 17.2 · Safari',
                                                                                  '203.0.113.9'))
        self.assertEqual(self.ligne(self.paul)['statut_libelle'], 'Présent')


class SansEmailEtSecuriteTests(LienBase):
    def test_apprenant_sans_email_pas_d_envoi_et_mention_sur_sa_ligne(self):
        Apprenant.objects.filter(pk=self.ines.pk).update(email='')
        self.ouvrir_matin()
        self.assertTrue(self.ligne(self.ines)['sans_email'])
        self.assertFalse(self.ligne(self.paul)['sans_email'])
        refus = self.envoyer(self.ines)
        self.assertEqual((refus.status_code, refus.json()['detail']),
                         (400, 'Inès Moreau n’a pas d’adresse e-mail : complétez sa fiche.'))
        mail.outbox.clear()
        self.assertEqual(envoyer_les_rappels(a(LUNDI, 9, 10)), 1)  # seulement Paul
        self.assertNotIn('ines', json.dumps(self.ligne(self.ines)))  # jamais l'adresse

    def test_a_distance_sans_email(self):
        Apprenant.objects.update(email='')
        Session.objects.filter(pk=self.session.pk).update(modalite=Session.Modalite.DISTANCIEL)
        self.matin = self.feuille()
        self.assertIn('aucun lien personnel n’a pu être envoyé', self.ouvrir_matin()['message'])

    def test_lien_faux_d_une_autre_feuille_ou_apprenant_retire(self):
        self.ouvrir_matin()
        self.assertEqual(self.page('faux').status_code, 404)
        autre_cle = signing.dumps({'f': self.matin.pk, 'a': self.paul.pk}, key='autre', salt=SEL_LIEN)
        self.assertEqual(self.page(autre_cle).json()['code'], 'LIEN_INVALIDE')
        # Le lien du QR code ne sert pas de lien personnel
        qr = self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/qr').json()['jeton']
        self.assertEqual(self.page(qr).status_code, 404)
        self.envoyer(self.ines)
        lien = self.lien_recu('ines@exemple.fr')
        self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.ines.pk}/retirer', '{}',
                         content_type='application/json')
        self.assertEqual(self.page(lien).json()['code'], 'LIEN_INVALIDE')
        self.assertEqual(self.signer(lien).status_code, 404)

    def test_lien_trop_ancien(self):
        self.ouvrir_matin()
        self.envoyer(self.paul)
        lien = self.lien_recu('paul@exemple.fr')
        with mock.patch('django.core.signing.time.time', return_value=signing.time.time() + 25 * 3600):
            self.assertEqual(self.page(lien).json()['code'], 'LIEN_INVALIDE')

    def test_autre_organisme_404_non_connecte_401(self):
        self.ouvrir_matin()
        autre = Client()
        connecter(autre, email='autre@centre.fr')
        url = f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.paul.pk}/lien'
        self.assertEqual(autre.post(url).status_code, 404)
        self.assertEqual(Client().post(url).status_code, 401)

    def test_ni_lien_ni_nom_ni_email_dans_les_journaux(self):
        self.ouvrir_matin()
        with self.assertLogs('quali_formation', level='DEBUG') as logs:
            self.envoyer(self.paul)
            lien = self.lien_recu('paul@exemple.fr')
            self.page(lien)
            self.signer(lien)
            envoyer_les_rappels(a(LUNDI, 9, 10))
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        for secret in (lien, 'Garnier', 'Moreau', 'paul@exemple.fr', 'ines@exemple.fr', '203.0.113.9'):
            self.assertNotIn(secret, journal)
        self.assertIn('Lien personnel envoyé', journal)
        self.assertIn('Rappel d', journal)

    def test_qr_code_et_telephone_toujours_possibles(self):
        """RG-E42 : le QR code reste possible à côté du lien (même feuille)."""
        self.ouvrir_matin()
        telephone = Telephone(self)
        self.assertEqual(telephone.scanner(self.matin).json()['etape'], 'CHOISIR')

    # Pour Telephone (QR code et code reçu), comme dans test_signature_apprenant
    def qr(self, feuille):
        return self.client.get(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/qr').json()['jeton']

    def code_recu(self):
        return re.search(r'\b(\d{6})\b', mail.outbox[-1].body).group(1)

    def test_deux_serveurs_un_seul_rappel_garanti_par_la_base(self):
        """La boucle verrouille chaque feuille (skip_locked) ; en dernier recours, la base refuse un 2e rappel."""
        from django.db import IntegrityError, transaction
        LienEmargement.objects.create(feuille=self.matin, apprenant=self.paul, envoye_le=a(LUNDI, 9, 10), motif='RAPPEL')
        with self.assertRaises(IntegrityError), transaction.atomic():
            LienEmargement.objects.create(feuille=self.matin, apprenant=self.paul, envoye_le=a(LUNDI, 9, 10),
                                          motif='RAPPEL')
        # Plusieurs liens envoyés à la main restent possibles (« Renvoyer le lien »)
        LienEmargement.objects.create(feuille=self.matin, apprenant=self.paul, envoye_le=a(LUNDI, 9, 11), motif='MANUEL')
        LienEmargement.objects.create(feuille=self.matin, apprenant=self.paul, envoye_le=a(LUNDI, 9, 12), motif='MANUEL')
