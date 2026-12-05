"""SCRUM-174 « Voir à qui un envoi est parti et ouvrir le document reçu » : GET …/envois/<envoi>/destinataires/ et
GET …/destinataires/<d>/documents/<n°>."""

from datetime import datetime
from unittest import mock

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, override_settings

from quali_formation import envois_automatiques as auto
from quali_formation.envois import PARIS
from quali_formation.models import (
    Apprenant,
    Envoi,
    EnvoiDestinataire,
    ModeleGenerique,
    ReponseQuestionnaire,
)
from quali_formation.test_envois import EnvoisBase
from quali_formation.test_envois_automatiques import A_L_HEURE, BOITE
from quali_formation.tests import connecter


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True, ADRESSE_FRONTEND='https://ecran.test')
class DestinatairesEnvoiTests(EnvoisBase):
    """Sophie Leroy et Paul Durand sont apprenants, Nadia Haddad formatrice, Atelier Leroy une entreprise dont
    l'interlocuteur (Marc Leroy, rh@leroy.fr) reçoit les e-mails."""

    def setUp(self):
        super().setUp()
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()
        self.leroy.interlocuteur_prenom, self.leroy.interlocuteur_nom = 'Marc', 'Leroy'
        self.leroy.save()

    def programmer(self, **changements):
        donnees = {'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                                {'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}],
                   'destinataires': [{'categorie': 'APPRENANT', 'id': a.pk} for a in (self.sophie, self.paul)]
                   + [{'categorie': 'FORMATEUR', 'id': self.nadia.pk}, {'categorie': 'ENTREPRISE', 'id': self.leroy.pk}]}
        donnees.update(changements)
        reponse = self.envoi(**donnees)
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return Envoi.objects.get(pk=reponse.json()['id'])

    def destinataires(self, envoi, client=None):
        return (client or self.client).get(f'{self.url()}{envoi.pk}/destinataires/')

    def lignes(self, envoi):
        return {d['nom']: d for d in self.destinataires(envoi).json()['destinataires']}

    def document(self, envoi, nom, numero, client=None):
        d = EnvoiDestinataire.objects.get(envoi=envoi, nom=nom)
        return (client or self.client).get(f'{self.url()}{envoi.pk}/destinataires/{d.pk}/documents/{numero}')

    # Critère 1 et avant l'envoi : chaque nom, son type, « Programmé le … »
    def test_critere1_avant_l_envoi_noms_types_et_programme(self):
        envoi = self.programmer()
        corps = self.destinataires(envoi).json()
        self.assertEqual(corps['envoi'], {'id': envoi.pk, 'date': '2026-12-02', 'heure': '09:00', 'statut': 'PROGRAMME',
                                          'motif_non_envoi': ''})
        self.assertEqual([(d['categorie'], d['nom'], d['etat']) for d in corps['destinataires']], [
            ('APPRENANT', 'Sophie Leroy', 'PROGRAMME'), ('APPRENANT', 'Paul Durand', 'PROGRAMME'),
            ('FORMATEUR', 'Nadia Haddad', 'PROGRAMME'), ('ENTREPRISE', 'Atelier Leroy', 'PROGRAMME')])
        sophie = corps['destinataires'][0]
        self.assertEqual((sophie['email'], sophie['envoye'], sophie['documents'], sophie['questionnaires']),
                         ('', None, [], []))

    # Critères 2 et 6 : après l'envoi, date, heure et adresse ; entreprise : son interlocuteur
    def test_critere2_et_6_apres_l_envoi_date_heure_adresse_et_interlocuteur(self):
        envoi = self.programmer()
        with mock.patch('quali_formation.envois_automatiques.timezone.now',
                        return_value=datetime(2026, 12, 2, 9, 0, 12, tzinfo=PARIS)):
            auto.envoyer_les_envois_dus(A_L_HEURE)
        lignes = self.lignes(envoi)
        self.assertEqual({n: (d['etat'], d['email'], d['envoye']) for n, d in lignes.items()}, {
            'Sophie Leroy': ('ENVOYE', 'sophie@exemple.fr', {'date': '2026-12-02', 'heure': '09:00'}),
            'Paul Durand': ('ENVOYE', 'paul@exemple.fr', {'date': '2026-12-02', 'heure': '09:00'}),
            'Nadia Haddad': ('ENVOYE', 'nadia@exemple.fr', {'date': '2026-12-02', 'heure': '09:00'}),
            'Atelier Leroy': ('ENVOYE', 'rh@leroy.fr', {'date': '2026-12-02', 'heure': '09:00'})})
        self.assertEqual(lignes['Atelier Leroy']['interlocuteur'], 'Marc Leroy')
        self.assertEqual(lignes['Sophie Leroy']['interlocuteur'], '')
        self.assertEqual(lignes['Sophie Leroy']['documents'], [{'numero': 1, 'nom': 'Convocation', 'importe': False}])

    def test_entreprise_a_son_adresse_generale_pas_d_interlocuteur(self):
        self.leroy.interlocuteur_email = ''
        self.leroy.save()
        envoi = self.programmer(destinataires=[{'categorie': 'ENTREPRISE', 'id': self.leroy.pk}])
        ligne = self.destinataires(envoi).json()['destinataires'][0]
        self.assertEqual((ligne['nom'], ligne['interlocuteur']), ('Atelier Leroy', ''))

    # Critères 3 et 4 : le PDF à son nom, identique à celui reçu, même si le modèle change ensuite
    def test_critere3_et_4_pdf_recu_identique_et_fige(self):
        envoi = self.programmer()
        auto.envoyer_les_envois_dus(A_L_HEURE)
        recu = next(e for e in mail.outbox if e.to == ['sophie@exemple.fr']).attachments[0]
        ModeleGenerique.objects.create(proprietaire=self.compte, type='CONVOCATION', contenu='<p>Nouvelle version</p>')
        self.sophie.nom = 'Leroy-Martin'
        self.sophie.save()
        reponse = self.document(envoi, 'Sophie Leroy', 1)
        self.assertEqual((reponse.status_code, reponse['Content-Type']), (200, 'application/pdf'))
        self.assertEqual(reponse.content, recu[1])
        self.assertIn('inline', reponse['Content-Disposition'])
        self.assertIn('Convocation - Sophie Leroy.pdf', reponse['Content-Disposition'])
        self.assertNotEqual(reponse.content, self.document(envoi, 'Paul Durand', 1).content)  # PDF au nom de chacun

    def test_fichier_importe_tel_quel(self):
        importe = self.client.post(f'{self.url()}fichiers/',
                                   {'fichier': SimpleUploadedFile('reglement.pdf', b'%PDF-1.4 reglement')}).json()
        envoi = self.programmer(elements=[{'type': 'FICHIER', 'reference': str(importe['id'])}],
                                destinataires=[{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        auto.envoyer_les_envois_dus(A_L_HEURE)
        self.assertEqual(self.lignes(envoi)['Sophie Leroy']['documents'],
                         [{'numero': 1, 'nom': 'reglement.pdf', 'importe': True}])
        self.assertEqual(self.document(envoi, 'Sophie Leroy', 1).content, b'%PDF-1.4 reglement')

    # Critère 5 : apprenant inscrit après l'envoi : absent
    def test_critere5_apprenant_inscrit_apres_l_envoi_absent(self):
        envoi = self.programmer()
        auto.envoyer_les_envois_dus(A_L_HEURE)
        self.session.apprenants.add(Apprenant.objects.create(organisme=self.compte.organisme, prenom='Léa',
                                                             nom='Nouvelle', email='lea@exemple.fr'))
        self.assertNotIn('Léa Nouvelle', self.lignes(envoi))
        self.assertEqual(len(self.lignes(envoi)), 4)

    # Critère 7 : questionnaire : « Répondu le … » ou « En attente » pour chaque destinataire
    def test_critere7_questionnaire_repondu_ou_en_attente(self):
        envoi = self.programmer()
        auto.envoyer_les_envois_dus(A_L_HEURE)
        sophie = EnvoiDestinataire.objects.get(envoi=envoi, nom='Sophie Leroy')
        reponse = ReponseQuestionnaire.objects.create(envoi=envoi, destinataire=sophie,
                                                      element=envoi.elements.get(type='QUESTIONNAIRE'),
                                                      questionnaire={}, reponses={})
        ReponseQuestionnaire.objects.filter(pk=reponse.pk).update(date_reception=datetime(2026, 12, 5, 17, 42, tzinfo=PARIS))
        lignes = self.lignes(envoi)
        nom = self.questionnaire.nom
        self.assertEqual(lignes['Sophie Leroy']['questionnaires'],
                         [{'nom': nom, 'reponse': reponse.pk, 'repondu': {'date': '2026-12-05', 'heure': '17:42'}}])
        self.assertEqual(lignes['Paul Durand']['questionnaires'], [{'nom': nom, 'reponse': None, 'repondu': None}])
        # La réponse s'ouvre en lecture seule, comme dans l'onglet Questionnaires (SCRUM-172)
        lue = self.client.get(f'/sessions/{self.session.pk}/questionnaires/{reponse.pk}/')
        self.assertEqual((lue.status_code, lue.json()['destinataire']), (200, 'Sophie Leroy'))

    # Décision BA : envoi « Non envoyé » : chaque destinataire en échec, avec la raison de l'envoi
    def test_non_envoye_echec_et_raison(self):
        org = self.compte.organisme
        org.email_envoi = ''
        org.save()
        envoi = self.programmer()
        auto.envoyer_les_envois_dus(A_L_HEURE)
        corps = self.destinataires(envoi).json()
        self.assertEqual((corps['envoi']['statut'], corps['envoi']['motif_non_envoi']),
                         ('NON_ENVOYE', auto.MOTIF_ADRESSE_CENTRE))
        self.assertEqual({d['etat'] for d in corps['destinataires']}, {'ECHEC'})
        self.assertEqual(corps['destinataires'][0]['documents'], [])

    # Critère 8 : autre centre jamais ; documents introuvables
    def test_critere8_autre_centre_et_documents_introuvables(self):
        envoi = self.programmer()
        self.assertEqual(self.document(envoi, 'Sophie Leroy', 1).status_code, 404)  # pas encore parti
        auto.envoyer_les_envois_dus(A_L_HEURE)
        autre = Client()
        connecter(autre, 'autre@organisme.fr')
        for reponse in (self.destinataires(envoi, autre), self.document(envoi, 'Sophie Leroy', 1, autre)):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))
        self.assertEqual(self.destinataires(envoi, Client()).status_code, 401)
        self.assertEqual(self.client.get(f'{self.url()}999999/destinataires/').json()['code'], 'ENVOI_INTROUVABLE')
        for numero in (2, 3):  # questionnaire (pas de fichier), numéro hors de l'envoi
            self.assertEqual(self.document(envoi, 'Sophie Leroy', numero).status_code, 404)
        sophie = EnvoiDestinataire.objects.get(envoi=envoi, nom='Sophie Leroy')
        autre_envoi = self.programmer()
        reponse = self.client.get(f'{self.url()}{autre_envoi.pk}/destinataires/{sophie.pk}/documents/1')
        self.assertEqual(reponse.status_code, 404)  # destinataire d'un autre envoi
