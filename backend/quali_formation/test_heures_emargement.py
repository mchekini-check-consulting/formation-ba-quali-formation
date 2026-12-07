"""SCRUM-274 (E10) : heures réellement suivies (RG-E32) et état de présence (RG-E33). Un test de calcul par statut et pour
l'arrondi, puis un test par critère d'acceptation (CA1 à CA5). L'heure est simulée (emargement.maintenant).
Session de Base : lundi 7 au lundi 14 décembre 2026 (12 demi-journées), matin 9 h 00 – 12 h 30, après-midi
13 h 30 – 17 h 00 ; retard au-delà de 15 minutes."""

import io
import json
from unittest import mock

import openpyxl
from django.test import Client

from quali_formation import signatures
from quali_formation.emargement_heures import (
    format_heures,
    heures_de_la_session,
    heures_feuille,
    toutes_terminees,
)
from quali_formation.envois import document_de_fin_dans_envoi, envoi_service
from quali_formation.envois_automatiques import EnvoiImpossible, preparer
from quali_formation.models import (
    DocumentGenere,
    Envoi,
    EnvoiElement,
    ModeleOrigine,
    SignatureApprenant,
)
from quali_formation.services import ErreurMetier
from quali_formation.test_cloture_emargement import ClotureBase
from quali_formation.test_documents_session import texte_pdf
from quali_formation.test_emargement import LUNDI, a
from quali_formation.tests import connecter

FIN_DE_SESSION = a(LUNDI.replace(day=14), 18, 0)  # tout est clôturé ou non émargé


class HeuresBase(ClotureBase):
    def heures(self, apprenant, feuille=None):
        feuille = feuille or self.matin
        feuille.refresh_from_db()
        return heures_feuille(feuille, apprenant, SignatureApprenant.objects.filter(feuille=feuille,
                                                                                    apprenant=apprenant).first())

    def matin_cloture(self, *signatures):
        """Signatures [(apprenant, heure, minute, départ ou None)], puis clôture du matin à 12 h 40."""
        for apprenant, heure, minute, depart in signatures:
            self.signer_a(apprenant, heure, minute)
            if depart:
                self.depart(apprenant, depart)
        self.cloturer_a_12_40()

    def cloturer_a_12_40(self):
        self.heure(a(LUNDI, 12, 40))
        self.assertEqual(self.cloturer().status_code, 200)


class CalculTests(HeuresBase):
    def test_present_toute_la_duree_meme_dans_le_seuil(self):
        self.matin_cloture((self.paul, 9, 14, None))
        self.assertEqual((self.heures(self.paul)['statut'], self.heures(self.paul)['suivies']), ('PRESENT', 210))

    def test_retard_de_l_arrivee_a_la_fin(self):
        self.matin_cloture((self.paul, 10, 12, None))
        h = self.heures(self.paul)
        self.assertEqual((h['statut'], h['prevues'], h['suivies']), ('RETARD', 210, 138))  # 10 h 12 -> 12 h 30

    def test_parti_avant_la_fin_du_debut_au_depart(self):
        self.matin_cloture((self.paul, 9, 4, '11:30'))
        self.assertEqual(self.heures(self.paul)['suivies'], 150)  # 9 h 00 -> 11 h 30

    def test_retard_puis_parti_de_l_arrivee_au_depart(self):
        self.matin_cloture((self.paul, 10, 12, '11:30'))
        self.assertEqual(self.heures(self.paul)['suivies'], 78)  # 10 h 12 -> 11 h 30

    def test_absent_zero(self):
        self.matin_cloture()
        h = self.heures(self.ines)
        self.assertEqual((h['statut'], h['prevues'], h['suivies']), ('ABSENT', 210, 0))

    def test_retire_ni_prevues_ni_suivies(self):
        self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.ines.pk}/retirer', '{}',
                         content_type='application/json')
        self.matin_cloture((self.paul, 9, 4, None))
        self.assertEqual(self.heures(self.ines), {'statut': 'RETIRE', 'statut_libelle': 'Retiré', 'prevues': 0,
                                                  'suivies': 0, 'depart_libelle': ''})

    def test_non_emargee_zero_et_signalee(self):
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')
        self.heure(a(LUNDI, 17, 30))
        h = self.heures(self.paul, apres_midi)
        self.assertEqual((h['statut'], h['prevues'], h['suivies']), ('NON_EMARGEE', 210, 0))

    def test_pas_encore_cloturee_pas_encore_comptee(self):
        self.signer_a(self.paul, 9, 4)
        self.assertIsNone(self.heures(self.paul)['suivies'])

    def test_horaires_modifies_de_la_demi_journee(self):
        self.heure(a(LUNDI, 13, 0))
        apres_midi = self.feuille(periode='APRES_MIDI')
        self.client.post(f'/sessions/{self.session.pk}/emargement/{apres_midi.pk}/horaires',
                         json.dumps({'heure_debut': '14:00', 'heure_fin': '17:00', 'modalite': 'PRESENTIEL',
                                     'salle': 'Lyon', 'prevenir': False}), content_type='application/json')
        self.heure(a(LUNDI, 13, 50))
        self.lancer(apres_midi)
        self.heure(a(LUNDI, 14, 10))
        self.envoyer(self.paul, apres_midi)
        self.signer(self.lien_recu('paul@exemple.fr'))
        self.heure(a(LUNDI, 17, 10))
        self.cloturer(feuille=apres_midi)
        self.assertEqual(self.heures(self.paul, apres_midi)['suivies'], 180)  # 14 h 00 -> 17 h 00

    def test_arrondi_du_total_au_quart_d_heure_inferieur(self):
        self.matin_cloture((self.paul, 10, 12, None), (self.ines, 9, 4, None))
        paul = heures_de_la_session(self.session, self.paul)
        self.assertEqual((paul['suivies'], paul['suivies_arrondies']), (138, 135))  # 2 h 18 -> 2 h 15
        ines = heures_de_la_session(self.session, self.ines)
        self.assertEqual((ines['suivies'], ines['suivies_arrondies']), (210, 210))  # 3 h 30 reste 3 h 30
        self.assertEqual([format_heures(m) for m in (832 - 832 % 15, 825, 899 - 899 % 15, 0)],
                         ['13 h 45', '13 h 45', '14 h 45', '0 h 00'])


class CriteresTests(HeuresBase):
    def test_ca1_ca2_total_de_la_session_selon_chaque_statut_retire_hors_calcul(self):
        self.client.post(f'/sessions/{self.session.pk}/emargement/{self.matin.pk}/apprenants/{self.ines.pk}/retirer', '{}',
                         content_type='application/json')
        self.matin_cloture((self.paul, 10, 12, '11:30'))
        self.heure(FIN_DE_SESSION)
        ines = heures_de_la_session(self.session, self.ines)
        self.assertEqual((ines['prevues'], ines['suivies'], ines['non_emargees']), (11 * 210, 0, 11))
        paul = heures_de_la_session(self.session, self.paul)
        self.assertEqual((paul['prevues'], paul['suivies_arrondies']), (12 * 210, 75))  # 1 h 18 -> 1 h 15

    def test_ca3_la_variable_est_remplie_dans_le_certificat_et_l_attestation(self):
        self.matin_cloture((self.paul, 10, 12, None), (self.ines, 9, 4, None))
        self.heure(FIN_DE_SESSION)
        for type_modele in ('CERTIFICAT', 'ATTESTATION'):
            reponse = self.client.post(f'/sessions/{self.session.pk}/documents/{type_modele}/generer')
            self.assertEqual(reponse.status_code, 201, reponse.content)
            contenus = {d.apprenant_id: d.contenu for d in DocumentGenere.objects.filter(type=type_modele)}
            self.assertIn('2 h 15', contenus[self.paul.pk])
            self.assertIn('3 h 30', contenus[self.ines.pk])
        certificat = DocumentGenere.objects.get(type='CERTIFICAT', apprenant=self.paul)
        self.assertIn('pour une durée de 2 h 15 (durée prévue', ' '.join(texte_pdf(bytes(certificat.fichier)).split()))
        self.assertNotIn('heures (durée prévue', ModeleOrigine.objects.get(type='CERTIFICAT').contenu)

    def test_ca4_etat_de_presence_en_pdf_et_en_excel_non_emargees_signalees(self):
        self.matin_cloture((self.paul, 10, 12, '11:30'))
        self.heure(a(LUNDI, 17, 30))  # après-midi non émargé, le reste à venir
        reponse = self.client.get(f'/sessions/{self.session.pk}/etat-presence.pdf')
        self.assertEqual((reponse.status_code, reponse['Content-Type']), (200, 'application/pdf'))
        self.assertIn('attachment', reponse['Content-Disposition'])
        texte = ' '.join(texte_pdf(reponse.content).split())
        for mention in ('ÉTAT DE PRÉSENCE', 'Excel intermédiaire', 'Paul Garnier', 'Inès Moreau', 'Lun 07/12 matin',
                        'non émargée', 'Absent · 0 h 00', 'Heures prévues', 'Heures suivies', '42 h 00', '1 h 15',
                        'Feuilles non émargées (0 heure suivie) : Lun 07/12 après-midi'):
            with self.subTest(mention=mention):
                self.assertIn(mention, texte)
        reponse = self.client.get(f'/sessions/{self.session.pk}/etat-presence.xlsx')
        self.assertEqual(reponse.status_code, 200)
        self.assertTrue(reponse['Content-Type'].startswith('application/vnd.openxmlformats'))
        lignes = [[c for c in ligne] for ligne in openpyxl.load_workbook(io.BytesIO(reponse.content)).active.values]
        titres = next(ligne for ligne in lignes if ligne[0] == 'Apprenant')
        self.assertEqual((titres[1], titres[2], titres[-2], titres[-1]),
                         ('Lun 07/12 matin', 'Lun 07/12 après-midi · non émargée', 'Heures prévues', 'Heures suivies'))
        paul = next(ligne for ligne in lignes if ligne[0] == 'Paul Garnier')
        self.assertEqual((paul[1], paul[2], paul[3], paul[-2], paul[-1]),
                         ('Retard · arrivé à 10 h 12 · Parti à 11 h 30 · 1 h 18', 'Non émargée · 0 h 00', '—', '42 h 00',
                          '1 h 15'))
        self.assertTrue(any(ligne[0] and str(ligne[0]).startswith('Feuilles non émargées') for ligne in lignes))

    def test_ca4_droits_et_format(self):
        autre = Client()
        connecter(autre, email='autre@centre.fr')
        for suffixe in ('pdf', 'xlsx'):
            url = f'/sessions/{self.session.pk}/etat-presence.{suffixe}'
            self.assertEqual(autre.get(url).status_code, 404)
            self.assertEqual(Client().get(url).status_code, 401)
        self.assertEqual(self.client.get(f'/sessions/{self.session.pk}/etat-presence.doc').status_code, 404)

    def test_ca5_certificat_et_attestation_bloques_tant_que_tout_n_est_pas_termine(self):
        self.matin_cloture((self.paul, 9, 4, None))
        self.assertFalse(toutes_terminees(self.session))
        message = 'Toutes les demi-journées doivent être clôturées avant de produire ce document.'
        for type_modele in ('CERTIFICAT', 'ATTESTATION'):
            reponse = self.client.post(f'/sessions/{self.session.pk}/documents/{type_modele}/generer')
            self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, message))
        # Les autres documents ne sont pas concernés
        self.assertEqual(self.client.post(f'/sessions/{self.session.pk}/documents/CONVOCATION/generer').status_code, 201)
        # Envoi par e-mail : programmé possible, « Envoyer maintenant » refusé, programmé parti trop tôt : Non envoyé
        envoi = Envoi.objects.create(session=self.session, mode=Envoi.Mode.AUTOMATIQUE, date_envoi=LUNDI,
                                     heure_envoi=a(LUNDI, 9).time(), cree_par=self.compte)
        EnvoiElement.objects.create(envoi=envoi, type=EnvoiElement.Type.DOCUMENT, reference='CERTIFICAT',
                                    nom='Certificat', ordre=0)
        self.assertEqual(document_de_fin_dans_envoi(envoi), message)
        with self.assertRaises(ErreurMetier) as refus:
            envoi_service.controler_avant_envoi(envoi)
        self.assertEqual(refus.exception.code, 'DEMI_JOURNEES_NON_CLOTUREES')
        with self.assertRaises(EnvoiImpossible) as impossible:
            preparer(envoi)
        self.assertEqual(impossible.exception.motif, message)
        # Fin de la session : tout est clôturé ou non émargé, plus de blocage
        self.heure(FIN_DE_SESSION)
        self.assertTrue(toutes_terminees(self.session))
        self.assertIsNone(document_de_fin_dans_envoi(envoi))
        self.assertEqual(self.client.post(f'/sessions/{self.session.pk}/documents/CERTIFICAT/generer').status_code, 201)

    def test_ca5_envoi_pour_signature_bloque(self):
        zone = '<div class="sigz" data-signataires="organisme" data-ordre="libre"><p>x</p></div>'
        reglage = {'signataires': ['organisme'], 'ordre': 'libre', 'verification': 'email', 'expiration_jours': 14,
                   'relance_jours': 3}
        self.client.put('/modeles/CERTIFICAT', json.dumps({'contenu': '<h1>Certificat</h1>' + zone, 'signature': reglage}),
                        content_type='application/json')
        preparer_signature = lambda: self.client.get('/signatures/preparer',
                                                     {'reference': 'CERTIFICAT', 'session': self.session.pk}).json()
        # Après le dernier jour (règle de SCRUM-262 respectée) mais des demi-journées pas clôturées
        with mock.patch.object(signatures.timezone, 'localdate', return_value=LUNDI.replace(day=15)):
            self.assertEqual(preparer_signature()['blocage'],
                             {'code': 'DEMI_JOURNEES_NON_CLOTUREES',
                              'message': 'Toutes les demi-journées doivent être clôturées avant de produire ce document.'})
            # Le matin (ouvert) clôturé, les autres non émargées à la fin de la session : plus de blocage
            self.cloturer_a_12_40()
            self.heure(FIN_DE_SESSION)
            self.assertNotEqual((preparer_signature()['blocage'] or {}).get('code'), 'DEMI_JOURNEES_NON_CLOTUREES')
