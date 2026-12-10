"""SCRUM-170 « Programmer un envoi depuis l'onglet Documents » : GET / POST /sessions/<id>/envois/."""

from datetime import date, datetime
from unittest import mock

from django.test import TestCase

from quali_formation.envois import PARIS, message_sans_email
from quali_formation.models import (
    Apprenant,
    Entreprise,
    Envoi,
    FichierImporte,
    Formateur,
    Formation,
    Formulaire,
    FormulaireOrigine,
    ModeleFormation,
    ModeleGenerique,
    Session,
)
from quali_formation.tests import connecter


class EnvoisBase(TestCase):
    """Session du centre avec apprenants, formateur et entreprises (préparation commune)."""

    def setUp(self):
        # « Maintenant » fixé au 28/11/2026 10:00 à Paris : les envois de décembre 2026 sont à venir
        patch = mock.patch('quali_formation.envois.maintenant_paris', return_value=datetime(2026, 11, 28, 10, 0, tzinfo=PARIS))
        patch.start()
        self.addCleanup(patch.stop)
        self.compte = connecter(self.client)
        org = self.compte.organisme
        formation = Formation.objects.create(reference='F-1', intitule='Excel avancé', proprietaire=self.compte)
        self.leroy = Entreprise.objects.create(organisme=org, raison_sociale='Atelier Leroy', siret='12345678900011',
                                               email='contact@leroy.fr', interlocuteur_email='rh@leroy.fr')
        self.durand = Entreprise.objects.create(organisme=org, raison_sociale='Société Durand', siret='12345678900012')
        self.sophie = Apprenant.objects.create(organisme=org, prenom='Sophie', nom='Leroy', email='sophie@exemple.fr',
                                               entreprise_cliente=self.leroy)
        self.thomas = Apprenant.objects.create(organisme=org, prenom='Thomas', nom='Petit', email='')
        self.paul = Apprenant.objects.create(organisme=org, prenom='Paul', nom='Durand', email='paul@exemple.fr',
                                             entreprise_cliente=self.durand)
        self.hors_session = Apprenant.objects.create(organisme=org, prenom='Hugo', nom='Weber', email='h@exemple.fr')
        self.nadia = Formateur.objects.create(organisme=org, prenom='Nadia', nom='Haddad', email='nadia@exemple.fr')
        self.session = Session.objects.create(formation=formation, date_debut=date(2026, 12, 3),
                                              date_fin=date(2026, 12, 5), lieu='Lyon')
        self.session.apprenants.set([self.sophie, self.thomas, self.paul])
        self.session.formateurs.set([self.nadia])
        self.questionnaire = FormulaireOrigine.objects.filter(type='QUESTIONNAIRE').first()

    def url(self, session=None):
        return f'/sessions/{(session or self.session).pk}/envois/'

    def envoi(self, **changements):
        donnees = {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                         {'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}],
            'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk},
                              {'categorie': 'FORMATEUR', 'id': self.nadia.pk},
                              {'categorie': 'ENTREPRISE', 'id': self.leroy.pk}],
            'date': '2026-12-02', 'heure': '09:00', 'mode': 'AUTOMATIQUE',
        }
        donnees.update(changements)
        return self.client.post(self.url(), donnees, content_type='application/json')


class EnvoisSessionTests(EnvoisBase):
    """SCRUM-170 : programmer un envoi, liste des envois."""

    def test_ca6_programmer_enregistre_l_envoi_avec_tous_ses_elements(self):
        reponse = self.envoi()
        self.assertEqual(reponse.status_code, 201)
        corps = reponse.json()
        self.assertEqual((corps['date'], corps['heure'], corps['mode']), ('2026-12-02', '09:00', 'AUTOMATIQUE'))
        self.assertEqual([(e['type'], e['nom']) for e in corps['elements']],
                         [('DOCUMENT', 'Convocation'), ('QUESTIONNAIRE', self.questionnaire.nom)])
        # Entreprise : adresse de l'interlocuteur d'abord (décision BA)
        self.assertEqual([(d['categorie'], d['nom'], d['email']) for d in corps['destinataires']], [
            ('APPRENANT', 'Sophie Leroy', 'sophie@exemple.fr'), ('FORMATEUR', 'Nadia Haddad', 'nadia@exemple.fr'),
            ('ENTREPRISE', 'Atelier Leroy', 'rh@leroy.fr')])
        envoi = Envoi.objects.get()
        self.assertEqual((envoi.session, envoi.cree_par, envoi.elements.count(), envoi.destinataires.count()),
                         (self.session, self.compte, 2, 3))
        liste = self.client.get(self.url()).json()['envois']
        self.assertEqual([e['id'] for e in liste], [envoi.pk])

    def test_mode_me_le_rappeler_et_doublons_ignores(self):
        element = {'type': 'DOCUMENT', 'reference': 'PROGRAMME'}
        apprenant = {'categorie': 'APPRENANT', 'id': self.sophie.pk}
        reponse = self.envoi(mode='RAPPEL', elements=[element, element], destinataires=[apprenant, apprenant])
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual((len(reponse.json()['elements']), len(reponse.json()['destinataires'])), (1, 1))
        self.assertEqual(Envoi.objects.get().mode, 'RAPPEL')

    def test_entreprise_sans_interlocuteur_adresse_de_l_entreprise_sinon_sans_email(self):
        self.leroy.interlocuteur_email = ''
        self.leroy.save()
        reponse = self.envoi(destinataires=[{'categorie': 'ENTREPRISE', 'id': self.leroy.pk}])
        self.assertEqual(reponse.json()['destinataires'][0]['email'], 'contact@leroy.fr')
        reponse = self.envoi(destinataires=[{'categorie': 'ENTREPRISE', 'id': self.durand.pk}])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DESTINATAIRE_SANS_EMAIL'))

    def test_ca4_destinataire_sans_email_rien_n_est_enregistre(self):
        for mode in ('AUTOMATIQUE', 'RAPPEL'):
            reponse = self.envoi(mode=mode, destinataires=[{'categorie': 'APPRENANT', 'id': self.thomas.pk},
                                                           {'categorie': 'APPRENANT', 'id': self.sophie.pk}])
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DESTINATAIRE_SANS_EMAIL'))
            self.assertEqual(reponse.json()['detail'],
                             "1 destinataire n’a pas d’adresse e-mail : Thomas Petit. "
                             "Ajoutez son adresse ou décochez-le pour programmer l’envoi.")
        self.assertFalse(Envoi.objects.exists())

    def test_message_sans_email_au_pluriel(self):
        self.assertEqual(message_sans_email(['Thomas Petit', 'Société Durand']),
                         "2 destinataires n’ont pas d’adresse e-mail : Thomas Petit, Société Durand. "
                         "Ajoutez leur adresse ou décochez-les pour programmer l’envoi.")

    def test_ca6_etape_incomplete_rien_n_est_enregistre(self):
        for manque in ({'elements': []}, {'destinataires': []}, {'date': ''}, {'heure': ''}, {'mode': ''},
                       {'mode': 'PIGEON'}):
            self.assertEqual(self.envoi(**manque).status_code, 400, manque)
        self.assertFalse(Envoi.objects.exists())

    def test_element_ou_destinataire_inconnu_refuse(self):
        cas = [
            ({'elements': [{'type': 'DOCUMENT', 'reference': 'INCONNU'}]}, 'ELEMENT_INTROUVABLE'),
            ({'elements': [{'type': 'QUESTIONNAIRE', 'reference': 'origine-INCONNU'}]}, 'ELEMENT_INTROUVABLE'),
            ({'destinataires': [{'categorie': 'APPRENANT', 'id': self.hors_session.pk}]}, 'DESTINATAIRE_INTROUVABLE'),
            ({'destinataires': [{'categorie': 'FORMATEUR', 'id': self.sophie.pk}]}, 'DESTINATAIRE_INTROUVABLE'),
        ]
        for changement, code in cas:
            reponse = self.envoi(**changement)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, code), changement)
        self.assertFalse(Envoi.objects.exists())

    def test_questionnaire_et_quiz_du_centre_acceptes(self):
        """SCRUM-277 : un quiz s'envoie comme un questionnaire (décision BA)."""
        org = self.compte.organisme
        cree = Formulaire.objects.create(organisme=org, type='QUESTIONNAIRE', nom='Mon questionnaire',
                                         contenu={'sections': []})
        quiz = Formulaire.objects.create(organisme=org, type='QUIZ', nom='Mon quiz', contenu={'sections': []})
        reponse = self.envoi(elements=[{'type': 'QUESTIONNAIRE', 'reference': str(cree.pk)}])
        self.assertEqual((reponse.status_code, reponse.json()['elements'][0]['nom']), (201, 'Mon questionnaire'))
        # SCRUM-278 : un quiz ne s'envoie qu'aux apprenants
        reponse = self.envoi(elements=[{'type': 'QUESTIONNAIRE', 'reference': str(quiz.pk)}],
                             destinataires=[{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.assertEqual((reponse.status_code, reponse.json()['elements'][0]['nom']), (201, 'Mon quiz'))

    def test_ca7_envoi_invisible_depuis_un_autre_centre(self):
        self.assertEqual(self.envoi().status_code, 201)
        connecter(self.client, 'autre@organisme.fr')
        for reponse in (self.client.get(self.url()), self.envoi()):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))
        self.assertEqual(Envoi.objects.count(), 1)

    def test_non_connecte_401(self):
        self.client.logout()
        self.assertEqual(self.client.get(self.url()).status_code, 401)

    def test_onglet_entreprises_donne_l_adresse_d_envoi(self):
        entreprises = self.client.get(f'/sessions/{self.session.pk}/entreprises/').json()['entreprises']
        self.assertEqual({e['raison_sociale']: e['email'] for e in entreprises},
                         {'Atelier Leroy': 'rh@leroy.fr', 'Société Durand': ''})


class ModifierSupprimerEnvoiTests(EnvoisBase):
    """SCRUM-173 « Modifier ou supprimer un envoi programmé » : PUT / DELETE /sessions/<id>/envois/<envoi>/."""

    def setUp(self):
        super().setUp()
        self.id_envoi = self.envoi().json()['id']

    def url_envoi(self, envoi=None, session=None):
        return f'{self.url(session)}{envoi or self.id_envoi}/'

    def modifier(self, url=None, **changements):
        donnees = {'elements': [{'type': 'DOCUMENT', 'reference': 'PROGRAMME'}],
                   'destinataires': [{'categorie': 'APPRENANT', 'id': self.paul.pk}],
                   'date': '2026-12-07', 'heure': '14:30', 'mode': 'RAPPEL'}
        donnees.update(changements)
        return self.client.put(url or self.url_envoi(), donnees, content_type='application/json')

    def test_ca2_enregistrer_remplace_tout_l_envoi(self):
        reponse = self.modifier()
        self.assertEqual(reponse.status_code, 200)
        corps = reponse.json()
        self.assertEqual((corps['id'], corps['date'], corps['heure'], corps['mode']),
                         (self.id_envoi, '2026-12-07', '14:30', 'RAPPEL'))
        self.assertEqual([e['nom'] for e in corps['elements']], ['Programme de la formation'])
        self.assertEqual([(d['categorie'], d['nom']) for d in corps['destinataires']], [('APPRENANT', 'Paul Durand')])
        envoi = Envoi.objects.get()
        self.assertEqual((envoi.elements.count(), envoi.destinataires.count(), str(envoi.date_envoi)),
                         (1, 1, '2026-12-07'))

    def test_modification_invalide_rien_ne_change(self):
        for changement, statut in (({'elements': []}, 400), ({'mode': ''}, 400),
                                   ({'destinataires': [{'categorie': 'APPRENANT', 'id': self.thomas.pk}]}, 400),
                                   ({'elements': [{'type': 'DOCUMENT', 'reference': 'INCONNU'}]}, 400)):
            self.assertEqual(self.modifier(**changement).status_code, statut, changement)
        envoi = Envoi.objects.get()
        self.assertEqual((str(envoi.date_envoi), envoi.mode, envoi.elements.count(), envoi.destinataires.count()),
                         ('2026-12-02', 'AUTOMATIQUE', 2, 3))

    def test_destinataire_sans_email_message_avec_enregistrer(self):
        reponse = self.modifier(destinataires=[{'categorie': 'APPRENANT', 'id': self.thomas.pk}])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DESTINATAIRE_SANS_EMAIL'))
        self.assertEqual(reponse.json()['detail'], "1 destinataire n’a pas d’adresse e-mail : Thomas Petit. "
                                                   "Ajoutez son adresse ou décochez-le pour enregistrer l’envoi.")
        self.assertIn('décochez-les pour enregistrer l’envoi.', message_sans_email(['A', 'B'], 'enregistrer'))

    def test_ca4_supprimer_l_envoi_et_son_contenu(self):
        reponse = self.client.delete(self.url_envoi())
        self.assertEqual(reponse.status_code, 204)
        self.assertFalse(Envoi.objects.exists())
        self.assertEqual(self.client.get(self.url()).json()['envois'], [])
        self.assertEqual(self.client.delete(self.url_envoi()).json()['code'], 'ENVOI_INTROUVABLE')

    def test_envoi_d_une_autre_session_introuvable(self):
        autre = Session.objects.create(formation=self.session.formation, date_debut=date(2026, 12, 10),
                                       date_fin=date(2026, 12, 10))
        for reponse in (self.client.delete(self.url_envoi(session=autre)),
                        self.modifier(url=self.url_envoi(session=autre))):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'ENVOI_INTROUVABLE'))
        self.assertEqual(Envoi.objects.count(), 1)

    def test_ca6_envoi_d_un_autre_centre_ni_modifiable_ni_supprimable(self):
        connecter(self.client, 'autre@organisme.fr')
        for reponse in (self.modifier(), self.client.delete(self.url_envoi())):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))
        envoi = Envoi.objects.get()
        self.assertEqual((envoi.mode, envoi.elements.count()), ('AUTOMATIQUE', 2))


class VisualiserDocumentEnvoiTests(EnvoisBase):
    """SCRUM-207 « Visualiser un document d'un envoi programmé » : GET /sessions/<id>/envois/<envoi>/elements/<n°>/."""

    def setUp(self):
        super().setUp()
        self.id_envoi = self.envoi().json()['id']  # 1 : Convocation, 2 : questionnaire d'origine

    def lire(self, numero, suffixe=''):
        return self.client.get(f'{self.url()}{self.id_envoi}/elements/{numero}/{suffixe}')

    def test_ca1_document_type_sans_personnalisation(self):
        reponse = self.lire(1)
        self.assertEqual(reponse.status_code, 200)
        corps = reponse.json()
        self.assertEqual((corps['type'], corps['nom'], corps['importe']), ('DOCUMENT', 'Convocation', False))
        self.assertIn('{{', corps['contenu'])  # variables non remplacées
        self.assertTrue(corps['variables'])
        self.assertTrue(all({'code', 'libelle'} <= set(v) for v in corps['variables']))

    def test_ca2_second_element_questionnaire_en_lecture(self):
        corps = self.lire(2).json()
        self.assertEqual((corps['type'], corps['nom']), ('QUESTIONNAIRE', self.questionnaire.nom))
        self.assertIn('sections', corps['contenu'])

    def test_version_qui_sera_envoyee_formation_puis_generique(self):
        ModeleGenerique.objects.create(proprietaire=self.compte, type='CONVOCATION', contenu='<p>Générique</p>',
                                       statut='IMPORTE', nom_fichier_importe='convoc.docx')
        corps = self.lire(1).json()
        self.assertEqual((corps['contenu'], corps['importe']), ('<p>Générique</p>', True))
        ModeleFormation.objects.create(formation=self.session.formation, type='CONVOCATION', contenu='<p>Formation</p>')
        corps = self.lire(1).json()
        self.assertEqual((corps['contenu'], corps['importe']), ('<p>Formation</p>', False))

    def test_document_en_word(self):
        reponse = self.lire(1, 'export.docx')
        self.assertEqual(reponse.status_code, 200)
        self.assertTrue(reponse['Content-Type'].startswith('application/vnd.openxmlformats-officedocument'))
        self.assertIn('attachment', reponse['Content-Disposition'])
        self.assertEqual((self.lire(2, 'export.docx').status_code), 404)  # questionnaire : pas de Word

    def test_element_inexistant_404(self):
        for numero in (0, 3):
            reponse = self.lire(numero)
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'ELEMENT_INTROUVABLE'))

    def test_ca4_document_d_un_autre_centre_inaccessible(self):
        connecter(self.client, 'autre@organisme.fr')
        for reponse in (self.lire(1), self.lire(1, 'export.docx')):
            self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))


class DateAVenirTests(EnvoisBase):
    """Un envoi ne peut être programmé ni modifié à une date et une heure déjà passées (heure de Paris)."""

    MESSAGE = 'La date et l’heure de l’envoi doivent être à venir.'

    def test_programmer_dans_le_passe_refuse_quel_que_soit_le_mode(self):
        for date_envoi, heure, mode in (('2026-11-27', '09:00', 'AUTOMATIQUE'), ('2026-11-28', '09:59', 'RAPPEL'),
                                        ('2026-11-28', '10:00', 'AUTOMATIQUE')):
            reponse = self.envoi(date=date_envoi, heure=heure, mode=mode)
            self.assertEqual((reponse.status_code, reponse.json()['code'], reponse.json()['detail']),
                             (400, 'DATE_PASSEE', self.MESSAGE))
        self.assertFalse(Envoi.objects.exists())
        self.assertEqual(self.envoi(date='2026-11-28', heure='10:01').status_code, 201)

    def test_modifier_dans_le_passe_refuse(self):
        id_envoi = self.envoi().json()['id']
        donnees = {'elements': [{'type': 'DOCUMENT', 'reference': 'PROGRAMME'}],
                   'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
                   'date': '2026-11-01', 'heure': '09:00', 'mode': 'RAPPEL'}
        reponse = self.client.put(f'{self.url()}{id_envoi}/', donnees, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DATE_PASSEE'))
        self.assertEqual(str(Envoi.objects.get().date_envoi), '2026-12-02')

    def test_heure_de_paris(self):
        # 28/11/2026 10:00 à Paris = 09:00 UTC : 09:30 à Paris est déjà passé, même si 09:30 UTC ne l'est pas
        self.assertEqual(self.envoi(date='2026-11-28', heure='09:30').json()['code'], 'DATE_PASSEE')


class MaintenantParisTests(TestCase):
    def test_heure_actuelle_a_paris(self):
        from quali_formation.envois import maintenant_paris
        self.assertEqual(str(maintenant_paris().tzinfo), 'Europe/Paris')


class ImporterDocumentTests(EnvoisBase):
    """SCRUM-205 « Importer un document pour un envoi » : POST /sessions/<id>/envois/fichiers/, puis l'envoi."""

    def importer(self, nom='programme.pdf', contenu=b'%PDF-1.4 test', session=None):
        from django.core.files.uploadedfile import SimpleUploadedFile
        return self.client.post(f'{self.url(session)}fichiers/', {'fichier': SimpleUploadedFile(nom, contenu)})

    def test_ca1_import_d_un_pdf(self):
        reponse = self.importer()
        self.assertEqual(reponse.status_code, 201)
        corps = reponse.json()
        self.assertEqual((corps['nom'], corps['format'], corps['taille']), ('programme.pdf', 'pdf', 13))
        f = FichierImporte.objects.get()
        self.assertEqual((f.organisme, f.envoi, bytes(f.contenu)), (self.compte.organisme, None, b'%PDF-1.4 test'))

    def test_ca4_format_ou_taille_refuses_rien_n_est_importe(self):
        reponse = self.importer('photo.gif')
        self.assertEqual((reponse.status_code, reponse.json()['code'], reponse.json()['detail']),
                         (400, 'FORMAT_INVALIDE', 'Format non accepté. Utilisez un PDF, un Word ou une image.'))
        reponse = self.importer('gros.pdf', b'x' * (10 * 1024 * 1024 + 1))
        self.assertEqual((reponse.status_code, reponse.json()['code'], reponse.json()['detail']),
                         (400, 'FICHIER_TROP_VOLUMINEUX', 'Ce fichier dépasse 10 Mo.'))
        reponse = self.client.post(f'{self.url()}fichiers/', {})
        self.assertEqual(reponse.json()['code'], 'FICHIER_REQUIS')
        self.assertFalse(FichierImporte.objects.exists())
        for nom in ('a.PDF', 'b.docx', 'c.doc', 'd.jpg', 'e.jpeg', 'f.png'):
            self.assertEqual(self.importer(nom).status_code, 201, nom)

    def test_ca3_fichier_et_document_de_la_bibliotheque_dans_un_seul_envoi(self):
        id_fichier = self.importer().json()['id']
        elements = [{'type': 'FICHIER', 'reference': str(id_fichier)}, {'type': 'DOCUMENT', 'reference': 'CONVOCATION'}]
        reponse = self.envoi(elements=elements)
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual([(e['type'], e['nom']) for e in reponse.json()['elements']],
                         [('FICHIER', 'programme.pdf'), ('DOCUMENT', 'Convocation')])
        envoi = Envoi.objects.get()
        self.assertEqual(FichierImporte.objects.get().envoi, envoi)
        # Le fichier est rattaché à cet envoi seulement : un autre envoi ne peut pas le reprendre
        reponse = self.envoi(elements=[{'type': 'FICHIER', 'reference': str(id_fichier)}])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ELEMENT_INTROUVABLE'))

    def test_ca5_pas_dans_la_bibliotheque(self):
        self.importer()
        modeles = self.client.get('/modeles/').json()['modeles']
        questionnaires = self.client.get('/formulaires/?type=QUESTIONNAIRE').json()['formulaires']
        self.assertNotIn('programme.pdf', [m['nom'] for m in modeles] + [q['nom'] for q in questionnaires])

    def test_ca6_fichier_d_un_autre_centre_inaccessible(self):
        id_fichier = self.importer().json()['id']
        id_envoi = self.envoi(elements=[{'type': 'FICHIER', 'reference': str(id_fichier)}]).json()['id']
        connecter(self.client, 'autre@organisme.fr')
        self.assertEqual(self.importer().json()['code'], 'SESSION_INTROUVABLE')
        reponse = self.client.get(f'{self.url()}{id_envoi}/elements/1/fichier')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))

    def test_fichier_d_un_autre_centre_ne_peut_pas_etre_mis_dans_un_envoi(self):
        from quali_formation.tests import creer_centre
        autre = FichierImporte.objects.create(organisme=creer_centre('Autre'), nom='x.pdf', format='pdf', taille=1,
                                              contenu=b'x')
        for reference in (str(autre.pk), 'abc'):
            reponse = self.envoi(elements=[{'type': 'FICHIER', 'reference': reference}])
            self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ELEMENT_INTROUVABLE'))

    def test_lecture_tel_quel_pdf_affiche_word_telecharge(self):
        pdf = self.importer().json()['id']
        word = self.importer('convention.docx', b'PK word').json()['id']
        id_envoi = self.envoi(elements=[{'type': 'FICHIER', 'reference': str(pdf)},
                                        {'type': 'FICHIER', 'reference': str(word)},
                                        {'type': 'DOCUMENT', 'reference': 'CONVOCATION'}]).json()['id']
        base = f'{self.url()}{id_envoi}/elements/'
        self.assertEqual(self.client.get(f'{base}1/').json(),
                         {'type': 'FICHIER', 'nom': 'programme.pdf', 'format': 'pdf', 'contenu': None, 'importe': False,
                          'variables': []})
        self.assertTrue(self.client.get(f'{base}2/').json()['importe'])
        reponse = self.client.get(f'{base}1/fichier')
        self.assertEqual((reponse.status_code, reponse['Content-Type'], reponse.content), (200, 'application/pdf', b'%PDF-1.4 test'))
        self.assertTrue(reponse['Content-Disposition'].startswith('inline'))
        reponse = self.client.get(f'{base}2/fichier')
        self.assertTrue(reponse['Content-Disposition'].startswith('attachment'))
        self.assertEqual(self.client.get(f'{base}3/fichier').status_code, 404)  # document type : pas un fichier

    def test_modification_retirer_le_fichier_le_supprime_suppression_de_l_envoi_aussi(self):
        f1 = self.importer().json()['id']
        f2 = self.importer('b.png', b'png').json()['id']
        id_envoi = self.envoi(elements=[{'type': 'FICHIER', 'reference': str(f1)},
                                        {'type': 'FICHIER', 'reference': str(f2)}]).json()['id']
        donnees = {'elements': [{'type': 'FICHIER', 'reference': str(f2)}],
                   'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
                   'date': '2026-12-02', 'heure': '09:00', 'mode': 'RAPPEL'}
        reponse = self.client.put(f'{self.url()}{id_envoi}/', donnees, content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(list(FichierImporte.objects.values_list('pk', flat=True)), [f2])
        self.client.delete(f'{self.url()}{id_envoi}/')
        self.assertFalse(FichierImporte.objects.exists())
