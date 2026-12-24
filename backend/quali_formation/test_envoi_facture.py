"""SCRUM-290 « Envoyer une facture par e-mail » : GET /factures/<id>/envoi/ et POST /factures/<id>/envoyer/."""

from datetime import date, timedelta
from decimal import Decimal
from smtplib import SMTPException
from unittest import mock

from django.core import mail
from django.test import TestCase, override_settings
from django.utils import timezone

from quali_formation.envoi_facture import prochain_numero
from quali_formation.facturation import conditions_envoi
from quali_formation.models import (
    Apprenant,
    DocumentEnvoye,
    DocumentGenere,
    Entreprise,
    Envoi,
    EnvoiElement,
    Facture,
    Formation,
    LigneFacture,
    Organisme,
    Session,
)
from quali_formation.tests import connecter

BOITE = {'default': {'BACKEND': 'django.core.mail.backends.locmem.EmailBackend'}}


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True)
class EnvoiFactureTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        Organisme.objects.filter(pk=self.compte.organisme_id).update(
            raison_sociale='Cap Compétences', email_envoi='contact@cap.fr', iban='FR7630006000011234567890189',
            bic='BNPAFRPP', rcs='Lyon 123 456 789')
        self.organisme = Organisme.objects.get(pk=self.compte.organisme_id)
        formation = Formation.objects.create(reference='F-1', intitule='DevOps', proprietaire=self.compte)
        # Session passée : ses demi-journées, jamais lancées, sont « non émargées » (émargement clôturé)
        self.session = Session.objects.create(formation=formation, date_debut=date(2026, 12, 7), date_fin=date(2026, 12, 8))
        self.durand = Entreprise.objects.create(raison_sociale='Atelier Durand SARL', siret='98765432100012',
                                                organisme=self.organisme, email='compta@durand.fr')
        self.lea = Apprenant.objects.create(prenom='Léa', nom='Martin', email='lea@exemple.fr', organisme=self.organisme,
                                            entreprise_cliente=self.durand)
        self.paul = Apprenant.objects.create(prenom='Paul', nom='Durand', email='paul@exemple.fr', organisme=self.organisme,
                                             entreprise_cliente=self.durand)
        self.session.apprenants.set([self.lea, self.paul])
        self.facture = self.creer()

    def creer(self, apprenants=None, **champs):
        valeurs = {'organisme': self.organisme, 'session': self.session, 'type_client': 'ENTREPRISE', 'entreprise': self.durand,
                   'client_nom': 'Atelier Durand SARL', 'financeur': 'OPCO Santé', 'total_ht': Decimal(2100),
                   'total_ttc': Decimal(2100), 'delai_paiement': '30', 'date_debut_formation': date(2026, 12, 7),
                   'date_fin_formation': date(2026, 12, 8), **champs}
        facture = Facture.objects.create(**valeurs)
        for a in apprenants if apprenants is not None else (self.lea, self.paul):
            LigneFacture.objects.create(facture=facture, apprenant=a, heures_prevues=14, heures_realisees=14,
                                        montant_ht=Decimal(1050))
        return facture

    def preparer(self, facture=None):
        return self.client.get(f'/factures/{(facture or self.facture).pk}/envoi/')

    def envoyer(self, facture=None, **valeurs):
        corps = {'a': 'compta@durand.fr', 'objet': 'Facture', 'message': 'Bonjour', 'certificats': [], 'feuilles': False,
                 **valeurs}
        return self.client.post(f'/factures/{(facture or self.facture).pk}/envoyer/', corps, content_type='application/json')

    # ---- Préparation ----

    def test_preparation_entreprise_avec_financeur(self):
        d = self.preparer().json()
        annee = timezone.localdate().year
        self.assertEqual((d['blocages'], d['numero_prevu'], d['a']), ([], f'FAC-{annee}-0001', 'compta@durand.fr'))
        self.assertEqual(d['objet'], f'Facture FAC-{annee}-0001 · Formation DevOps · 2 salariés')
        self.assertEqual(d['message'], (
            f'Bonjour,\n\nVeuillez trouver ci-joint la facture FAC-{annee}-0001 d’un montant de 2 100,00 € pour la formation '
            '« DevOps » du 07/12/2026 au 08/12/2026 (salariés : Léa Martin, Paul Durand).\nLes certificats de réalisation '
            'et les feuilles d’émargement sont joints pour votre demande de remboursement auprès de OPCO Santé.\n\n'
            'Cordialement,\nCap Compétences'))
        self.assertEqual(d['pieces_jointes'], [
            {'type': 'FACTURE', 'nom': f'Facture FAC-{annee}-0001.pdf', 'obligatoire': True},
            {'type': 'CERTIFICAT', 'apprenant': self.lea.pk, 'nom': 'Certificat de réalisation · Léa Martin.pdf'},
            {'type': 'CERTIFICAT', 'apprenant': self.paul.pk, 'nom': 'Certificat de réalisation · Paul Durand.pdf'}])

    def test_preparation_particulier_sans_financeur(self):
        Entreprise.objects.filter(pk=self.durand.pk).update(interlocuteur_email='rh@durand.fr')
        self.assertEqual(self.preparer().json()['a'], 'rh@durand.fr')  # interlocuteur d'abord
        facture = self.creer([self.lea], type_client='PARTICULIER', entreprise=None, apprenant=self.lea, client_nom='Léa Martin',
                             financeur='', total_ttc=Decimal(1050))
        d = self.preparer(facture).json()
        self.assertEqual(d['a'], 'lea@exemple.fr')
        self.assertTrue(d['objet'].endswith('· Formation DevOps · Léa Martin'))
        self.assertIn('(Léa Martin).\n\nCordialement,', d['message'])
        self.assertNotIn('remboursement', d['message'])
        sans = self.creer([self.paul], type_client='PARTICULIER', entreprise=None, apprenant=None, client_nom='X')
        self.assertEqual(self.preparer(sans).json()['a'], '')

    def test_feuilles_signees_proposees_et_jointes(self):
        feuille = mock.Mock()
        with mock.patch('quali_formation.envoi_facture._feuilles_cloturees', return_value=[feuille, feuille]), \
                mock.patch('quali_formation.envoi_facture.fichier_feuille', return_value=(b'%PDF feuille', 'Feuille.pdf')):
            self.assertEqual(self.preparer().json()['pieces_jointes'][-1],
                             {'type': 'FEUILLES', 'nom': 'Feuilles d’émargement.pdf', 'nombre': 2})
            self.assertEqual(self.envoyer(feuilles=True).status_code, 200)
        self.assertEqual([nom for nom, _, _ in mail.outbox[0].attachments][1:], ['Feuille.pdf', 'Feuille.pdf'])

    # ---- Blocages ----

    def test_blocage_parametres(self):
        Organisme.objects.filter(pk=self.organisme.pk).update(iban='')
        self.assertEqual(self.preparer().json()['blocages'], ['PARAMETRES'])
        reponse = self.envoyer()
        self.assertEqual((reponse.status_code, reponse.json()['code'], reponse.json()['blocages']), (400, 'ENVOI_BLOQUE', ['PARAMETRES']))
        self.assertEqual(Facture.objects.get(pk=self.facture.pk).statut, 'CREEE')

    def test_blocage_emargement(self):
        futur = timezone.localdate() + timedelta(days=30)
        futur += timedelta(days=max(0, 7 - futur.weekday()) if futur.weekday() >= 5 else 0)  # pas de demi-journée le week-end
        Session.objects.filter(pk=self.session.pk).update(date_debut=futur, date_fin=futur)
        Organisme.objects.filter(pk=self.organisme.pk).update(rcs='')
        self.assertEqual(self.preparer().json()['blocages'], ['PARAMETRES', 'EMARGEMENT'])
        self.assertEqual(self.envoyer().json()['blocages'], ['PARAMETRES', 'EMARGEMENT'])
        self.assertFalse(self.client.get(f'/sessions/{self.session.pk}/facturation/').json()['emargement_cloture'])
        self.assertEqual(mail.outbox, [])

    # ---- Envoi ----

    def test_envoi_numero_statut_echeance_pdf_fige_et_email(self):
        reponse = self.envoyer(a=' compta@durand.fr ', objet='Facture FAC-X', message='Bonjour', certificats=[self.lea.pk])
        self.assertEqual(reponse.status_code, 200)
        aujourd_hui = timezone.localdate()
        numero = f'FAC-{aujourd_hui.year}-0001'
        self.assertEqual(reponse.json()['numero'], numero)
        f = Facture.objects.get(pk=self.facture.pk)
        self.assertEqual((f.numero, f.statut, f.date_envoi, f.date_echeance), (numero, 'ENVOYEE', aujourd_hui,
                                                                               aujourd_hui + timedelta(days=30)))
        self.assertTrue(bytes(f.fichier_pdf).startswith(b'%PDF'))
        email = mail.outbox[0]
        self.assertEqual((email.to, email.from_email, email.reply_to, email.subject), (['compta@durand.fr'], 'contact@cap.fr',
                                                                                       ['contact@cap.fr'], 'Facture FAC-X'))
        self.assertEqual([nom for nom, _, _ in email.attachments], [f'Facture {numero}.pdf',
                                                                    'Certificat de réalisation · Léa Martin.pdf'])
        self.assertEqual(email.attachments[0][1], bytes(f.fichier_pdf))
        # Le certificat manquant est généré pour Léa seulement
        self.assertEqual(list(DocumentGenere.objects.filter(type='CERTIFICAT').values_list('apprenant__prenom', flat=True)), ['Léa'])

    def test_certificat_existant_reutilise(self):
        DocumentGenere.objects.create(session=self.session, type='CERTIFICAT', source='GENERIQUE', apprenant=self.paul,
                                      destinataire='Paul Durand', numero='CRT-2026-0099', contenu='',
                                      fichier=b'%PDF certificat de Paul', date_generation=timezone.now())
        self.envoyer(certificats=[self.paul.pk])
        self.assertEqual(mail.outbox[0].attachments[1][1], b'%PDF certificat de Paul')
        self.assertEqual(DocumentGenere.objects.count(), 1)

    def test_numerotation_sans_trou_et_par_annee(self):
        annee = timezone.localdate().year
        self.envoyer()
        deuxieme = self.creer([])
        with mock.patch('quali_formation.envoi_facture.mail.mailers') as mailers:
            mailers.default.__enter__.return_value.send_messages.side_effect = SMTPException
            echec = self.envoyer(deuxieme)
        self.assertEqual((echec.status_code, echec.json()['code'], echec.json()['detail']),
                         (502, 'ENVOI_IMPOSSIBLE', 'L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.'))
        relue = Facture.objects.get(pk=deuxieme.pk)
        self.assertEqual((relue.statut, relue.numero, relue.fichier_pdf), ('CREEE', '', None))  # rien n'est gardé
        self.assertEqual(Envoi.objects.count(), 1)
        self.assertEqual(self.envoyer(deuxieme).json()['numero'], f'FAC-{annee}-0002')
        Facture.objects.filter(pk=deuxieme.pk).update(numero=f'FAC-{annee - 1}-0007')  # une autre année
        self.assertEqual(prochain_numero(self.organisme, annee + 1), f'FAC-{annee + 1}-0001')
        self.assertEqual(prochain_numero(self.organisme, annee - 1), f'FAC-{annee - 1}-0008')

    def test_numero_prevu_remplace_si_un_autre_envoi_l_a_pris(self):
        annee = timezone.localdate().year
        autre = self.creer([])
        prevu = self.preparer().json()['numero_prevu']
        self.envoyer(autre)  # prend FAC-…-0001
        self.envoyer(objet=f'Facture {prevu}', message=f'la facture {prevu}', numero_prevu=prevu)
        self.assertEqual((mail.outbox[1].subject, mail.outbox[1].body), (f'Facture FAC-{annee}-0002', f'la facture FAC-{annee}-0002'))

    def test_echeances(self):
        aujourd_hui = timezone.localdate()
        for delai, jours in (('45', 45), ('RECEPTION', 0)):
            with self.subTest(delai=delai):
                facture = self.creer([], delai_paiement=delai)
                self.assertEqual(self.envoyer(facture).json()['date_echeance'], (aujourd_hui + timedelta(days=jours)).isoformat())

    def test_envoi_trace_dans_le_suivi(self):
        self.envoyer()
        f = Facture.objects.get(pk=self.facture.pk)
        envoi = Envoi.objects.get()
        self.assertEqual((envoi.session, envoi.statut, envoi.cree_par), (self.session, 'ENVOYE', self.compte))
        element = envoi.elements.get()
        self.assertEqual((element.type, element.reference, element.nom), ('FACTURE', str(f.pk), f'Facture {f.numero}'))
        destinataire = envoi.destinataires.get()
        self.assertEqual((destinataire.categorie, destinataire.entreprise, destinataire.email, destinataire.statut),
                         ('ENTREPRISE', self.durand, 'compta@durand.fr', 'ENVOYE'))
        self.assertEqual(bytes(DocumentEnvoye.objects.get().fichier), bytes(f.fichier_pdf))
        suivi = self.client.get(f'/sessions/{self.session.pk}/envois/').json()['envois']
        self.assertEqual(suivi[0]['elements'], [{'type': 'FACTURE', 'reference': str(f.pk), 'nom': f'Facture {f.numero}'}])

    def test_particulier_trace_en_apprenant(self):
        facture = self.creer([self.lea], type_client='PARTICULIER', entreprise=None, apprenant=self.lea, client_nom='Léa Martin')
        self.envoyer(facture, a='lea@exemple.fr')
        self.assertEqual(Envoi.objects.get().destinataires.get().categorie, 'APPRENANT')

    def test_apprenant_ajoute_apres_n_a_pas_de_rappel_pour_la_facture(self):
        self.envoyer()
        nouveau = Apprenant.objects.create(prenom='Zoé', nom='Roy', email='zoe@exemple.fr', organisme=self.organisme)
        reponse = self.client.post(f'/sessions/{self.session.pk}/apprenants/', {'apprenants': [nouveau.pk]},
                                   content_type='application/json')
        self.assertEqual(reponse.json()['arrivees'][0]['a_envoyer'], [])
        self.assertFalse(EnvoiElement.objects.exclude(type='FACTURE').exists())

    # ---- Refus ----

    def test_adresse_invalide(self):
        for adresse in ('', 'pas une adresse'):
            reponse = self.envoyer(a=adresse)
            self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, 'Indiquez une adresse e-mail valide.'))
        self.assertEqual(self.client.post(f'/factures/{self.facture.pk}/envoyer/', ['x'], content_type='application/json').status_code, 400)

    def test_adresse_du_centre_manquante(self):
        Organisme.objects.filter(pk=self.organisme.pk).update(email_envoi='')
        reponse = self.envoyer()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ADRESSE_CENTRE'))

    @override_settings(ENVOI_EMAILS_ACTIF=False)
    def test_serveur_e_mail_absent(self):
        self.assertEqual(self.envoyer().status_code, 502)

    @override_settings(RECETTE_EMAILS=True)
    def test_echec_simule_de_recette(self):
        self.assertEqual(self.envoyer(a='introuvable@echec.test').status_code, 502)
        self.assertEqual(mail.outbox, [])

    def test_facture_deja_envoyee(self):
        self.envoyer()
        for reponse in (self.preparer(), self.envoyer()):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'FACTURE_DEJA_ENVOYEE'))

    def test_autre_organisme(self):
        connecter(self.client, email='lea@autre-centre.fr')
        self.assertEqual(self.preparer().status_code, 404)
        self.assertEqual(self.envoyer().status_code, 404)

    def test_conditions_envoi(self):
        self.assertEqual(conditions_envoi(self.facture), [])
