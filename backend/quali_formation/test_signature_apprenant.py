"""SCRUM-268 (E4) : l'apprenant signe sa présence en scannant le QR code : choix du nom, code à 6 chiffres, téléphone
reconnu, signature, preuves (RG-E05, RG-E09 à RG-E12, RG-E18, RG-E24). Un test par critère d'acceptation (CA1 à CA9),
puis la sécurité (limites, journaux, laissez-passer). L'heure est simulée (emargement.maintenant)."""

import json
import re
from datetime import datetime, timedelta
from email.utils import parsedate_to_datetime
from unittest import mock

from django.core import mail, signing
from django.test import Client
from django.utils import timezone

from quali_formation.emargement_apprenant import (
    SEL_ACCES,
    adresse_ip,
    appareil,
    email_masque,
    fin_de_session,
    nom_cookie,
)
from quali_formation.envois import PARIS
from quali_formation.models import (
    Apprenant,
    CodeIdentification,
    SignatureApprenant,
    TelephoneReconnu,
)
from quali_formation.test_emargement import LUNDI, SIGNATURE, Base, a

IPHONE = ('Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
          'Version/17.2 Mobile/15E148 Safari/604.1')


class Telephone:
    """Le téléphone d'un apprenant : son propre navigateur (cookies à part), comme un vrai téléphone."""

    def __init__(self, test):
        self.test = test
        self.client = Client(HTTP_USER_AGENT=IPHONE, HTTP_X_FORWARDED_FOR='203.0.113.7, 10.0.0.2')
        self.acces = None

    def scanner(self, feuille):
        jeton = self.test.qr(feuille)
        reponse = self.client.get(f'/emargement/scan/{jeton}/')
        if reponse.status_code == 200:
            self.acces = reponse.json()['acces']
        return reponse

    def post(self, action, corps=None):
        return self.client.post(f'/emargement/presence/{self.acces}/{action}', json.dumps(corps or {}),
                                content_type='application/json')

    def demander_code(self, apprenant):
        return self.post('code', {'apprenant': apprenant.pk})

    def verifier(self, apprenant, code):
        return self.post('verifier', {'apprenant': apprenant.pk, 'code': code})

    def signer(self, signature=SIGNATURE):
        return self.post('signer', {'signature': signature})

    def identifier(self, apprenant):
        """Choix du nom puis le code reçu par e-mail."""
        self.test.assertEqual(self.demander_code(apprenant).status_code, 200)
        reponse = self.verifier(apprenant, self.test.code_recu())
        self.test.assertEqual(reponse.status_code, 200, reponse.content)
        return reponse


class SignatureApprenantBase(Base):
    def setUp(self):
        super().setUp()
        self.heure(a(LUNDI, 9))
        self.matin = self.feuille()
        self.assertEqual(self.lancer(self.matin).status_code, 200)
        self.telephone = Telephone(self)

    def qr(self, feuille):
        return self.client.get(f'/sessions/{self.session.pk}/emargement/{feuille.pk}/qr').json()['jeton']

    def code_recu(self):
        return re.search(r'\b(\d{6})\b', mail.outbox[-1].body).group(1)

    def apres_midi(self):
        self.heure(a(LUNDI, 14))
        feuille = self.feuille(periode='APRES_MIDI')
        self.assertEqual(self.lancer(feuille).status_code, 200)
        return feuille


class CriteresTests(SignatureApprenantBase):
    def test_ca1_le_scan_ouvre_la_page_de_signature_sans_compte(self):
        reponse = self.telephone.scanner(self.matin)
        self.assertEqual(reponse.status_code, 200)
        page = reponse.json()
        self.assertEqual((page['formation'], page['date_libelle'], page['periode_libelle'], page['heure_fin']),
                         ('Excel intermédiaire', '07/12/2026', 'Matin', '12h30'))
        self.assertEqual(page['etape'], 'CHOISIR')
        self.assertTrue(page['acces'])
        # La page de l'apprenant ne montre que le nom et l'entreprise (ni e-mail ni téléphone)
        self.assertEqual(page['apprenants'], [{'id': self.paul.pk, 'nom': 'Paul Garnier', 'entreprise': ''},
                                              {'id': self.ines.pk, 'nom': 'Inès Moreau', 'entreprise': ''}])
        self.assertNotIn('exemple.fr', json.dumps(page))

    def test_ca2_choix_du_nom_puis_code_par_email(self):
        self.telephone.scanner(self.matin)
        reponse = self.telephone.demander_code(self.paul)
        self.assertEqual(reponse.json(), {'apprenant': self.paul.pk, 'email_masque': 'p•••@exemple.fr'})
        self.assertEqual(len(mail.outbox), 1)
        envoye = mail.outbox[0]
        self.assertEqual((envoye.to, envoye.from_email), (['paul@exemple.fr'], 'contact@centre.fr'))
        self.assertIn('Il est valable 10 minutes.', envoye.body)
        code = self.code_recu()
        # Seule l'empreinte du code est gardée
        self.assertNotIn(code, CodeIdentification.objects.get().empreinte)
        reponse = self.telephone.verifier(self.paul, code)
        self.assertEqual((reponse.status_code, reponse.json()['etape'], reponse.json()['prenom']), (200, 'SIGNER', 'Paul'))

    def test_ca3_code_faux_3_fois_refuse_il_faut_en_redemander_un(self):
        self.telephone.scanner(self.matin)
        self.telephone.demander_code(self.paul)
        bon = self.code_recu()
        faux = '000000' if bon != '000000' else '111111'
        self.assertEqual(self.telephone.verifier(self.paul, faux).json()['detail'], 'Code incorrect. Il vous reste 2 essais.')
        self.assertEqual(self.telephone.verifier(self.paul, faux).json()['detail'], 'Code incorrect. Il vous reste 1 essai.')
        troisieme = self.telephone.verifier(self.paul, faux)
        self.assertEqual((troisieme.status_code, troisieme.json()['code']), (410, 'CODE_PERIME'))
        self.assertEqual(self.telephone.verifier(self.paul, bon).json()['code'], 'CODE_PERIME')
        self.assertFalse(TelephoneReconnu.objects.exists())
        # Un nouveau code (après 1 minute) fonctionne
        self.heure(a(LUNDI, 9, 2))
        self.telephone.identifier(self.paul)

    def test_ca3_code_de_plus_de_10_minutes_refuse(self):
        self.telephone.scanner(self.matin)
        self.telephone.demander_code(self.paul)
        self.heure(a(LUNDI, 9, 11))
        reponse = self.telephone.verifier(self.paul, self.code_recu())
        self.assertEqual((reponse.status_code, reponse.json()['detail']),
                         (410, 'Ce code n’est plus valable. Demandez un nouveau code.'))

    def test_ca4_apprenant_sans_email_ne_peut_pas_signer(self):
        Apprenant.objects.filter(pk=self.ines.pk).update(email='')
        self.telephone.scanner(self.matin)
        reponse = self.telephone.demander_code(self.ines)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'SANS_EMAIL'))
        self.assertIn('Contactez votre organisme de formation', reponse.json()['detail'])
        self.assertEqual(mail.outbox, [])
        self.assertEqual(self.telephone.signer().json()['code'], 'NON_IDENTIFIE')

    def test_ca5_demi_journee_suivante_meme_telephone_sans_code(self):
        self.telephone.scanner(self.matin)
        reponse = self.telephone.identifier(self.paul)
        cookie = reponse.cookies[nom_cookie(self.session)]
        self.assertTrue(cookie['httponly'])
        self.assertTrue(cookie['secure'])
        self.assertEqual(cookie['samesite'], 'Lax')
        # RG-E10 : reconnu jusqu'à la fin du dernier jour (23 h 59, Paris). Django calcule la date du cookie avec l'heure
        # réelle de l'ordinateur (pas l'heure simulée du test) : une fois cette date passée, le cookie expire tout de suite
        fin = fin_de_session(self.session)
        self.assertEqual(fin, datetime(2026, 12, 14, 23, 59, 59, tzinfo=PARIS))
        attendu = max(fin, timezone.now())
        self.assertLess(abs(parsedate_to_datetime(cookie['expires']) - attendu), timedelta(seconds=3))
        self.telephone.signer()
        envoyes = len(mail.outbox)
        apres_midi = self.apres_midi()
        page = self.telephone.scanner(apres_midi).json()
        self.assertEqual((page['etape'], page['prenom']), ('SIGNER', 'Paul'))
        self.assertNotIn('apprenants', page)
        self.assertEqual(self.telephone.signer().json()['etape'], 'SIGNE')
        self.assertEqual(len(mail.outbox), envoyes)  # aucun nouveau code

    def test_ca6_telephone_lie_ne_signe_pas_pour_un_autre_et_ce_n_est_pas_moi(self):
        self.telephone.scanner(self.matin)
        self.telephone.identifier(self.paul)
        refus = self.telephone.demander_code(self.ines)
        self.assertEqual((refus.status_code, refus.json()['code']), (409, 'TELEPHONE_DEJA_LIE'))
        self.assertEqual(self.telephone.verifier(self.ines, '123456').json()['code'], 'TELEPHONE_DEJA_LIE')
        # « Ce n'est pas moi » : le lien est retiré, le cookie effacé, retour au choix du nom
        reponse = self.telephone.post('pas-moi')
        self.assertEqual(reponse.json()['etape'], 'CHOISIR')
        self.assertEqual(reponse.cookies[nom_cookie(self.session)].value, '')
        self.assertFalse(TelephoneReconnu.objects.exists())
        self.heure(a(LUNDI, 9, 2))
        self.assertEqual(self.telephone.identifier(self.ines).json()['prenom'], 'Inès')
        self.telephone.signer()
        self.assertEqual(list(SignatureApprenant.objects.values_list('apprenant', flat=True)), [self.ines.pk])

    def test_ca6_le_nouveau_telephone_remplace_l_ancien(self):
        ancien = self.telephone
        ancien.scanner(self.matin)
        ancien.identifier(self.paul)
        nouveau = Telephone(self)
        nouveau.scanner(self.matin)
        self.heure(a(LUNDI, 9, 2))
        nouveau.identifier(self.paul)
        self.assertEqual(TelephoneReconnu.objects.count(), 1)
        self.assertEqual(ancien.scanner(self.matin).json()['etape'], 'CHOISIR')

    def test_ca7_signature_vide_refusee_puis_confirmation_avec_l_heure(self):
        self.telephone.scanner(self.matin)
        self.telephone.identifier(self.paul)
        for vide in (None, '', 'data:image/png;base64,', 'data:image/png;base64,QUJD'):
            reponse = self.telephone.signer(vide)
            self.assertEqual((reponse.status_code, reponse.json()['detail']),
                             (400, 'Signez avec le doigt dans le cadre pour confirmer votre présence.'))
        self.assertFalse(SignatureApprenant.objects.exists())
        self.heure(a(LUNDI, 9, 4))
        reponse = self.telephone.signer()
        self.assertEqual((reponse.status_code, reponse.json()['etape'], reponse.json()['signe_a']), (200, 'SIGNE', '9h04'))
        # La feuille du gestionnaire : Présent, la signature et l'heure ; 1 signé sur 2
        feuille = self.client.get(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/').json()
        paul = next(ap for ap in feuille['apprenants'] if ap['id'] == self.paul.pk)
        self.assertEqual((paul['signature'], paul['signe_a'], paul['statut_libelle']), (SIGNATURE, '9h04', 'Présent'))
        self.assertEqual((feuille['signes'], feuille['attendus']), (1, 2))

    def test_ca8_deuxieme_scan_vous_avez_deja_signe(self):
        self.telephone.scanner(self.matin)
        self.telephone.identifier(self.paul)
        self.heure(a(LUNDI, 9, 4))
        self.telephone.signer()
        self.heure(a(LUNDI, 9, 30))
        page = self.telephone.scanner(self.matin).json()
        self.assertEqual((page['etape'], page['signe_a']), ('DEJA_SIGNE', '9h04'))
        reponse = self.telephone.signer()
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (409, 'Vous avez déjà signé à 9 h 04.'))
        self.assertEqual(SignatureApprenant.objects.count(), 1)

    def test_ca9_preuves_heure_serveur_mode_appareil_ip(self):
        self.telephone.scanner(self.matin)
        self.telephone.identifier(self.paul)
        self.heure(a(LUNDI, 9, 4))
        self.telephone.signer()
        preuve = SignatureApprenant.objects.get()
        self.assertEqual((preuve.feuille, preuve.apprenant), (self.matin, self.paul))
        self.assertEqual(preuve.signee_le, a(LUNDI, 9, 4))
        self.assertEqual(preuve.get_mode_display(), 'QR code')
        self.assertEqual(preuve.appareil, 'iOS 17.2 · Safari')
        self.assertEqual(preuve.navigateur_brut, IPHONE)
        self.assertEqual(preuve.adresse_ip, '203.0.113.7')
        self.assertEqual(preuve.signature, SIGNATURE)


class RetraitEtGroupeTests(SignatureApprenantBase):
    def test_apprenant_retire_absent_de_la_liste_et_ne_peut_pas_signer(self):
        self.telephone.scanner(self.matin)
        self.telephone.identifier(self.ines)
        self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.ines.pk}/retirer',
                         '{}', content_type='application/json')
        self.assertEqual(self.telephone.scanner(self.matin).json()['etape'], 'AUTRE_GROUPE')
        self.assertEqual(self.telephone.signer().json()['code'], 'AUTRE_GROUPE')
        autre = Telephone(self)
        noms = [ap['nom'] for ap in autre.scanner(self.matin).json()['apprenants']]
        self.assertEqual(noms, ['Paul Garnier'])
        self.assertEqual(autre.demander_code(self.ines).json()['code'], 'APPRENANT_INTROUVABLE')

    def test_rg_e44_apprenant_qui_a_signe_ne_se_retire_plus(self):
        self.telephone.scanner(self.matin)
        self.telephone.identifier(self.paul)
        self.telephone.signer()
        reponse = self.client.post(
            f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.paul.pk}/retirer', '{}',
            content_type='application/json')
        self.assertEqual(reponse.json()['code'], 'DEJA_SIGNE')

    def test_rg_e18_le_gestionnaire_n_a_aucune_route_pour_signer_a_la_place(self):
        reponse = self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.paul.pk}/signer',
                                   json.dumps({'signature': SIGNATURE}), content_type='application/json')
        self.assertEqual(reponse.status_code, 404)
        self.assertFalse(SignatureApprenant.objects.exists())


class SecuriteTests(SignatureApprenantBase):
    def test_demandes_de_code_limitees_1_par_minute_5_par_heure(self):
        self.telephone.scanner(self.matin)
        self.telephone.demander_code(self.paul)
        reponse = self.telephone.demander_code(self.paul)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (429, 'ATTENDRE'))
        for minute in (2, 4, 6, 8):
            self.heure(a(LUNDI, 9, minute))
            self.assertEqual(self.telephone.demander_code(self.paul).status_code, 200)
        self.heure(a(LUNDI, 9, 10))
        self.assertEqual(self.telephone.demander_code(self.paul).json()['code'], 'TROP_DE_DEMANDES')
        self.assertEqual(len(mail.outbox), 5)
        # Seul le dernier code compte
        self.assertEqual(CodeIdentification.objects.filter(utilise=False).count(), 1)

    def test_le_code_l_ip_et_l_email_n_apparaissent_jamais_dans_les_journaux(self):
        with self.assertLogs('quali_formation', level='DEBUG') as logs:
            self.telephone.scanner(self.matin)
            self.telephone.demander_code(self.paul)
            code = self.code_recu()
            self.telephone.verifier(self.paul, '999999' if code != '999999' else '888888')
            self.telephone.verifier(self.paul, code)
            self.telephone.signer()
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        for secret in (code, '203.0.113.7', 'paul@exemple.fr', 'Garnier', self.telephone.acces):
            self.assertNotIn(secret, journal)
        self.assertIn('Présence signée par un apprenant', journal)

    def test_email_impossible_sans_adresse_du_centre(self):
        self.org.email_envoi = ''
        self.org.save()
        self.telephone.scanner(self.matin)
        reponse = self.telephone.demander_code(self.paul)
        self.assertEqual(reponse.json()['detail'], 'Le code n’a pas pu être envoyé. Prévenez votre formateur.')
        self.assertFalse(CodeIdentification.objects.exists())

    def test_laissez_passer_30_minutes_falsifie_ou_apres_la_fin(self):
        self.telephone.scanner(self.matin)
        page = self.telephone.client.get(f'/emargement/presence/{self.telephone.acces}/')
        self.assertEqual(page.json()['etape'], 'CHOISIR')
        with mock.patch('django.core.signing.time.time', return_value=signing.time.time() + 31 * 60):
            expire = self.telephone.client.get(f'/emargement/presence/{self.telephone.acces}/')
        self.assertEqual((expire.status_code, expire.json()['code']), (410, 'ACCES_EXPIRE'))
        faux = signing.dumps({'p': self.matin.pk}, key='autre-cle', salt=SEL_ACCES)
        self.assertEqual(self.telephone.client.get(f'/emargement/presence/{faux}/').json()['code'], 'ACCES_INVALIDE')
        self.heure(a(LUNDI, 12, 30))
        fin = self.telephone.client.get(f'/emargement/presence/{self.telephone.acces}/')
        self.assertEqual((fin.status_code, fin.json()['detail']), (410, 'La demi-journée est terminée.'))

    def test_signature_apres_cloture_refusee(self):
        self.telephone.scanner(self.matin)
        self.telephone.identifier(self.paul)
        self.matin.refresh_from_db()
        self.matin.cloturee_le = a(LUNDI, 10)
        self.matin.save()
        self.assertEqual(self.telephone.signer().json()['code'], 'TERMINEE')

    def test_cookie_d_une_autre_session_ou_inconnu_non_reconnu(self):
        self.telephone.scanner(self.matin)
        self.telephone.client.cookies[nom_cookie(self.session)] = 'numero-invente'
        self.assertEqual(self.telephone.scanner(self.matin).json()['etape'], 'CHOISIR')
        self.assertEqual(self.telephone.signer().json()['code'], 'NON_IDENTIFIE')

    def test_apprenant_inconnu_ou_illisible(self):
        self.telephone.scanner(self.matin)
        for valeur in (None, 'abc', 999999):
            reponse = self.telephone.post('code', {'apprenant': valeur})
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'APPRENANT_INTROUVABLE'))


class OutilsTests(SignatureApprenantBase):
    def test_appareil_systeme_et_navigateur(self):
        self.assertEqual(appareil(IPHONE), 'iOS 17.2 · Safari')
        android = ('Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) '
                   'SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36')
        self.assertEqual(appareil(android), 'Android 14 · Samsung Internet')
        self.assertEqual(appareil('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36 Edg/120.0'),
                         'Windows · Edge')
        self.assertEqual(appareil('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_1) Gecko/20100101 Firefox/120.0'),
                         'macOS · Firefox')
        self.assertEqual(appareil(''), 'Système inconnu · Navigateur inconnu')

    def test_adresse_ip_de_la_passerelle_sinon_de_la_connexion(self):
        requete = mock.Mock(META={'HTTP_X_FORWARDED_FOR': 'pas-une-ip, 2001:db8::1', 'REMOTE_ADDR': '10.0.0.1'})
        self.assertEqual(adresse_ip(requete), '2001:db8::1')
        self.assertEqual(adresse_ip(mock.Mock(META={'REMOTE_ADDR': '10.0.0.1'})), '10.0.0.1')
        self.assertIsNone(adresse_ip(mock.Mock(META={})))

    def test_email_masque(self):
        self.assertEqual(email_masque('paul.garnier@gmail.com'), 'p•••@gmail.com')

    def test_cle_absente(self):
        self.telephone.scanner(self.matin)
        with self.settings(EMARGEMENT_CLE_LIENS=''):
            reponse = self.telephone.client.get(f'/emargement/presence/{self.telephone.acces}/')
        self.assertEqual(reponse.status_code, 503)

