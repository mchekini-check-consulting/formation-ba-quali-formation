"""SCRUM-202 « Créer le plan d'envoi à partir du plan type » : GET / POST /sessions/<id>/plan/, envois sans fichier ou
bloqués (ne partent pas), ajout du fichier, déblocage."""

from datetime import date, datetime, time, timedelta
from importlib import import_module
from unittest import mock

from django.apps import apps as django_apps
from django.utils import timezone

from quali_formation.envois import PARIS
from quali_formation.envois_automatiques import envois_dus, envoyer_maintenant, expedier
from quali_formation.models import Apprenant, Envoi, FichierImporte, Session
from quali_formation.notifications import creer_les_rappels
from quali_formation.plan_type import PLAN_TYPE, plan_type_service, repere
from quali_formation.services import ErreurMetier
from quali_formation.test_envois import EnvoisBase

MAINTENANT = datetime(2026, 11, 28, 10, 0, tzinfo=PARIS)


class PlanTypeBase(EnvoisBase):
    def setUp(self):
        super().setUp()
        patch = mock.patch('quali_formation.plan_type.maintenant_paris', return_value=MAINTENANT)
        patch.start()
        self.addCleanup(patch.stop)
        # Session de janvier 2027 : aucune date conseillée n'est dépassée
        self.janvier = Session.objects.create(formation=self.session.formation, date_debut=date(2027, 1, 18),
                                              date_fin=date(2027, 1, 20), lieu='Lyon')
        self.janvier.apprenants.set([self.sophie, self.thomas, self.paul])

    def url_plan(self, session=None):
        return f'/sessions/{(session or self.janvier).pk}/plan/'

    def proposer(self, session=None):
        return self.client.get(self.url_plan(session)).json()['lignes']

    def creer(self, lignes, session=None):
        return self.client.post(self.url_plan(session), {'lignes': lignes}, content_type='application/json')

    def tout(self, session=None, **elements):
        """Toutes les lignes proposées, avec leur date ; elements : {code: {type, reference}}."""
        return [{'code': l['code'], 'date': l['date'], 'heure': l['heure'], 'element': elements.get(l['code'])}
                for l in self.proposer(session)]


class ProposerPlanTests(PlanTypeBase):
    def test_ca1_les_12_envois_avec_leur_date_calculee(self):
        reponse = self.client.get(self.url_plan())
        self.assertEqual(reponse.status_code, 200)
        corps = reponse.json()
        self.assertEqual(corps['formation'], 'Excel avancé')
        lignes = corps['lignes']
        self.assertEqual([l['nom'] for l in lignes], [l.nom for l in PLAN_TYPE])
        self.assertEqual(len(lignes), 12)
        resume = {l['code']: (l['date'], l['heure'], l['repere'], l['mode'], l['attente']) for l in lignes}
        self.assertEqual(resume['ANALYSE_BESOIN'], ('2026-12-19', '09:00', 'J-30', 'AUTOMATIQUE', 'QUESTIONNAIRE'))
        self.assertEqual(resume['DEVIS'], ('2026-12-24', '09:00', 'J-25', 'RAPPEL', 'DOCUMENT'))
        self.assertEqual(resume['CONVENTION'], ('2026-12-28', '09:00', 'J-21', 'RAPPEL', 'DOCUMENT'))
        self.assertEqual(resume['CONVOCATION'], ('2027-01-11', '09:00', 'J-7', 'AUTOMATIQUE', 'DOCUMENT'))
        self.assertEqual(resume['EVALUATION'], ('2027-01-20', '16:30', 'Jour 3', 'AUTOMATIQUE', 'QUESTIONNAIRE'))
        self.assertEqual(resume['ATTESTATION'], ('2027-01-21', '09:00', 'J+1', 'AUTOMATIQUE', 'DOCUMENT'))
        self.assertEqual(resume['SATISFACTION_FROID'], ('2027-03-21', '09:00', 'J+60', 'AUTOMATIQUE', 'QUESTIONNAIRE'))
        self.assertFalse(any(l['depassee'] for l in lignes))
        # Destinataires par catégorie : 2 entreprises, 3 apprenants dont 1 particulier (Thomas)
        par_code = {l['code']: l for l in lignes}
        self.assertEqual(par_code['ANALYSE_BESOIN']['categories'], [
            {'categorie': 'ENTREPRISE', 'libelle': 'Entreprises', 'nombre': 2},
            {'categorie': 'APPRENANT', 'libelle': 'Apprenants', 'nombre': 3}])
        self.assertEqual(par_code['CONTRAT']['categories'], [{'categorie': 'PARTICULIER', 'libelle': 'Particuliers',
                                                             'nombre': 1}])
        self.assertEqual({l['motif_blocage'] for l in lignes}, {''})

    def test_ca7_date_conseillee_passee_proposee_le_lendemain_a_9h(self):
        lignes = {l['code']: l for l in self.proposer(self.session)}  # session du 03/12 au 05/12/2026
        analyse = lignes['ANALYSE_BESOIN']
        self.assertEqual((analyse['date_conseillee'], analyse['depassee']), ('2026-11-03', True))
        self.assertEqual((analyse['date'], analyse['heure']), ('2026-11-29', '09:00'))
        convocation = lignes['CONVOCATION']  # 26/11 : passée
        self.assertEqual((convocation['date'], convocation['depassee']), ('2026-11-29', True))
        positionnement = lignes['POSITIONNEMENT']  # J-5 = 28/11 09:00, déjà passé à 10:00
        self.assertTrue(positionnement['depassee'])
        evaluation = lignes['EVALUATION']
        self.assertEqual((evaluation['date'], evaluation['heure'], evaluation['depassee']), ('2026-12-05', '16:30', False))

    def test_session_seulement_particuliers_convention_et_devis_bloques(self):
        self.janvier.apprenants.set([self.thomas])
        lignes = {l['code']: l['motif_blocage'] for l in self.proposer()}
        self.assertEqual(lignes['CONVENTION'], 'Aucune entreprise dans la session')
        self.assertEqual(lignes['DEVIS'], 'Aucune entreprise dans la session')
        # Plusieurs types de destinataires : part à ceux qui existent (décision BA)
        self.assertEqual(lignes['PROGRAMME'], '')
        self.assertEqual(lignes['CONTRAT'], '')

    def test_session_introuvable(self):
        self.assertEqual(self.client.get('/sessions/999999/plan/').status_code, 404)
        self.assertEqual(self.client.post('/sessions/999999/plan/', {'lignes': [{'code': 'DEVIS', 'date': '2027-01-01',
                         'heure': '09:00'}]}, content_type='application/json').status_code, 404)

    def test_repere_pendant_la_formation(self):
        self.assertEqual(repere(date(2027, 1, 19), self.janvier), 'Jour 2')


class CreerPlanTests(PlanTypeBase):
    def test_ca4_seuls_les_envois_coches_sont_crees_sans_fichier(self):
        lignes = [l for l in self.tout() if l['code'] in ('DEVIS', 'CONVOCATION')]
        reponse = self.creer(lignes)
        self.assertEqual(reponse.status_code, 201)
        envois = reponse.json()['envois']
        self.assertEqual([(e['code_plan'], e['nom_plan'], e['attente'], e['elements']) for e in envois],
                         [('DEVIS', 'Devis', 'DOCUMENT', []), ('CONVOCATION', 'Convocation', 'DOCUMENT', [])])
        devis = envois[0]
        self.assertEqual((devis['date'], devis['heure'], devis['mode']), ('2026-12-24', '09:00', 'RAPPEL'))
        self.assertEqual((devis['date_conseillee'], devis['heure_conseillee']), ('2026-12-24', '09:00'))
        self.assertEqual([d['nom'] for d in devis['destinataires']], ['Société Durand', 'Atelier Leroy'])
        self.assertEqual([d['nom'] for d in envois[1]['destinataires']], ['Paul Durand', 'Sophie Leroy', 'Thomas Petit'])

    def test_ca2_ca3_fichier_et_questionnaire_choisis_dans_la_fenetre(self):
        fichier = FichierImporte.objects.create(organisme=self.compte.organisme, nom='devis.pdf', format='pdf',
                                                taille=3, contenu=b'pdf')
        reponse = self.creer(self.tout(
            DEVIS={'type': 'FICHIER', 'reference': str(fichier.pk)},
            PROGRAMME={'type': 'DOCUMENT', 'reference': 'PROGRAMME'},
            SATISFACTION_CHAUD={'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}))
        self.assertEqual(reponse.status_code, 201)
        par_code = {e['code_plan']: e for e in reponse.json()['envois']}
        self.assertEqual(len(par_code), 12)
        self.assertEqual(par_code['DEVIS']['elements'][0]['nom'], 'devis.pdf')
        self.assertEqual(par_code['PROGRAMME']['elements'][0]['type'], 'DOCUMENT')
        self.assertEqual(par_code['SATISFACTION_CHAUD']['elements'][0]['nom'], self.questionnaire.nom)
        fichier.refresh_from_db()
        self.assertEqual(fichier.envoi_id, par_code['DEVIS']['id'])

    def test_un_questionnaire_ne_va_pas_sur_une_ligne_document(self):
        lignes = [{**l, 'element': {'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'}}
                  for l in self.tout() if l['code'] == 'DEVIS']
        reponse = self.creer(lignes)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ELEMENT_INCOMPATIBLE'))
        self.assertFalse(Envoi.objects.exists())

    def test_ca8_date_choisie_et_date_passee_refusee(self):
        devis = next(l for l in self.tout() if l['code'] == 'DEVIS')
        reponse = self.creer([{**devis, 'date': '2026-12-30', 'heure': '14:00'}])
        envoi = reponse.json()['envois'][0]
        self.assertEqual((envoi['date'], envoi['heure'], envoi['date_conseillee']), ('2026-12-30', '14:00', '2026-12-24'))
        Envoi.objects.all().delete()
        reponse = self.creer([{**devis, 'date': '2026-11-01'}])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DATE_PASSEE'))
        self.assertFalse(Envoi.objects.exists())

    def test_lignes_invalides(self):
        devis = next(l for l in self.tout() if l['code'] == 'DEVIS')
        self.assertEqual(self.creer([{**devis, 'code': 'INCONNU'}]).json()['code'], 'LIGNE_INCONNUE')
        self.assertEqual(self.creer([devis, devis]).json()['code'], 'LIGNE_INCONNUE')
        self.assertEqual(self.creer([]).status_code, 400)
        with self.assertRaises(ErreurMetier):
            plan_type_service._controler_lignes(self.compte, self.janvier, [])

    def test_plan_deja_cree(self):
        devis = next(l for l in self.tout() if l['code'] == 'DEVIS')
        self.creer([devis])
        reponse = self.creer([devis])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'PLAN_DEJA_CREE'))
        self.assertEqual(Envoi.objects.count(), 1)

    def test_ca11_convention_aux_entreprises_contrat_aux_particuliers(self):
        par_code = {e['code_plan']: e for e in self.creer(self.tout()).json()['envois']}
        self.assertEqual({d['categorie'] for d in par_code['CONVENTION']['destinataires']}, {'ENTREPRISE'})
        self.assertEqual([d['nom'] for d in par_code['CONTRAT']['destinataires']], ['Thomas Petit'])
        self.assertEqual(par_code['CONVENTION']['motif_blocage'], '')


class BlocageTests(PlanTypeBase):
    def setUp(self):
        super().setUp()
        self.janvier.apprenants.set([self.thomas])  # uniquement un particulier
        self.creer(self.tout())
        self.convention = Envoi.objects.get(code_plan='CONVENTION')

    def test_ca12_convention_bloquee_sans_destinataire(self):
        self.assertEqual(self.convention.motif_blocage, 'Aucune entreprise dans la session')
        self.assertFalse(self.convention.destinataires.exists())
        contrat = Envoi.objects.get(code_plan='CONTRAT')
        self.assertEqual(contrat.motif_blocage, '')

    def test_ca13_ajouter_une_entreprise_debloque(self):
        reponse = self.client.post(f'/sessions/{self.janvier.pk}/apprenants/', {'apprenants': [self.sophie.pk]},
                                   content_type='application/json')
        self.assertIn(reponse.status_code, (200, 201))
        self.convention.refresh_from_db()
        self.assertEqual(self.convention.motif_blocage, '')
        self.assertEqual([d.nom for d in self.convention.destinataires.all()], ['Atelier Leroy'])

    def test_entreprise_ajoutee_a_la_fiche_debloque_a_la_lecture_et_par_le_planificateur(self):
        self.thomas.entreprise_cliente = self.durand
        self.thomas.save()
        envois = self.client.get(f'/sessions/{self.janvier.pk}/envois/').json()['envois']
        convention = next(e for e in envois if e['code_plan'] == 'CONVENTION')
        self.assertEqual((convention['motif_blocage'], convention['destinataires'][0]['nom']), ('', 'Société Durand'))
        self.assertEqual(plan_type_service.debloquer_tous(), 0)  # plus rien de bloqué (le devis l'est aussi : débloqué)

    def test_planificateur_debloque(self):
        self.thomas.entreprise_cliente = self.leroy
        self.thomas.save()
        self.assertEqual(plan_type_service.debloquer_tous(), 2)  # devis et convention
        self.assertEqual(plan_type_service.debloquer(self.janvier), 0)

    def passer_la_date(self, *codes):
        """Les envois bloqués `codes` étaient prévus le 01/11/2026 à 09:00 (date passée)."""
        Envoi.objects.filter(code_plan__in=codes).update(date_envoi=date(2026, 11, 1), heure_envoi=time(9, 0),
                                                         mode=Envoi.Mode.AUTOMATIQUE, date_choisie=True)

    def verifier_au_lendemain(self, code):
        envoi = Envoi.objects.get(code_plan=code)
        self.assertEqual((envoi.motif_blocage, envoi.date_envoi, envoi.heure_envoi, envoi.date_choisie,
                          envoi.reporte_lendemain), ('', date(2026, 11, 29), time(9, 0), False, True))  # « maintenant » : 28/11/2026 10:00
        self.assertEqual(envoi.date_programmation, MAINTENANT)
        return envoi

    def test_debloque_apres_sa_date_inscription_d_un_salarie_reprogramme_au_lendemain_9h(self):
        # KO qualif session 15 : Convention et Devis débloqués restaient au 08/12 09:00 (date passée)
        self.passer_la_date('CONVENTION', 'DEVIS')
        self.convention.elements.create(type='DOCUMENT', reference='CONVENTION', nom='Convention')
        avant = Envoi.objects.exclude(code_plan__in=['CONVENTION', 'DEVIS']).values_list('pk', 'date_envoi', 'heure_envoi')
        self.client.post(f'/sessions/{self.janvier.pk}/apprenants/', {'apprenants': [self.sophie.pk]},
                         content_type='application/json')
        convention = self.verifier_au_lendemain('CONVENTION')
        self.verifier_au_lendemain('DEVIS')
        self.assertEqual([d.nom for d in convention.destinataires.all()], ['Atelier Leroy'])
        self.assertNotIn(convention, envois_dus(MAINTENANT))  # ne part pas tout de suite
        self.assertEqual(list(Envoi.objects.exclude(code_plan__in=['CONVENTION', 'DEVIS'])
                              .values_list('pk', 'date_envoi', 'heure_envoi')), list(avant))

    def test_debloque_apres_sa_date_entreprise_ajoutee_a_la_fiche_reprogramme_au_lendemain_9h(self):
        self.passer_la_date('CONVENTION')
        prevu = Envoi.objects.get(code_plan='DEVIS').date_envoi
        self.convention.notifications.create(utilisateur=self.compte, type='VEILLE', echeance=MAINTENANT, texte='Rappel',
                                             date=MAINTENANT)
        self.thomas.entreprise_cliente = self.leroy
        self.thomas.save()
        self.assertEqual(plan_type_service.debloquer_tous(), 2)
        self.assertFalse(self.verifier_au_lendemain('CONVENTION').notifications.exists())  # rappel de l'ancienne date
        devis = Envoi.objects.get(code_plan='DEVIS')  # date à venir : inchangée
        self.assertEqual((devis.motif_blocage, devis.date_envoi, devis.reporte_lendemain), ('', prevu, False))

    def test_un_envoi_bloque_ne_part_pas_meme_a_la_main(self):
        self.convention.date_envoi = date(2026, 11, 28)
        self.convention.heure_envoi = time(9, 0)
        self.convention.mode = Envoi.Mode.AUTOMATIQUE
        self.convention.save()
        self.convention.elements.create(type='DOCUMENT', reference='CONVENTION', nom='Convention')
        self.assertNotIn(self.convention, envois_dus(MAINTENANT))
        with self.assertRaises(ErreurMetier) as erreur:
            envoyer_maintenant(self.compte, self.janvier.pk, self.convention.pk)
        self.assertEqual(erreur.exception.code, 'ENVOI_BLOQUE')

    def test_modifier_avec_des_destinataires_debloque(self):
        self.thomas.entreprise_cliente = self.leroy
        self.thomas.save()
        reponse = self.client.put(f'/sessions/{self.janvier.pk}/envois/{self.convention.pk}/', {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVENTION'}],
            'destinataires': [{'categorie': 'ENTREPRISE', 'id': self.leroy.pk}],
            'date': '2026-12-28', 'heure': '09:00', 'mode': 'RAPPEL'}, content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json()['motif_blocage'], '')


class EnvoiSansFichierTests(PlanTypeBase):
    def setUp(self):
        super().setUp()
        self.creer(self.tout())
        self.convocation = Envoi.objects.get(code_plan='CONVOCATION')
        self.url_element = f'/sessions/{self.janvier.pk}/envois/{self.convocation.pk}/element'

    def test_ca5_sans_fichier_il_ne_part_pas_ni_rappel(self):
        Envoi.objects.update(date_envoi=date(2026, 11, 28), heure_envoi=time(9, 0))
        self.assertFalse(envois_dus(MAINTENANT).exists())
        with mock.patch('quali_formation.notifications.maintenant_paris', return_value=MAINTENANT):
            self.assertEqual(creer_les_rappels(MAINTENANT), 0)
        with self.assertRaises(ErreurMetier) as erreur:
            envoyer_maintenant(self.compte, self.janvier.pk, self.convocation.pk)
        self.assertEqual(erreur.exception.code, 'ENVOI_INCOMPLET')

    def test_ca6_ajouter_le_fichier_depuis_la_frise(self):
        reponse = self.client.post(self.url_element, {'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                                   content_type='application/json')
        self.assertEqual(reponse.status_code, 200)
        corps = reponse.json()
        self.assertEqual(([e['nom'] for e in corps['elements']], corps['date']), (['Convocation'], '2027-01-11'))
        self.convocation.date_envoi = date(2026, 11, 28)
        self.convocation.heure_envoi = time(9, 0)
        self.convocation.save()
        self.assertIn(self.convocation, envois_dus(MAINTENANT))
        # Déjà complet : 409
        reponse = self.client.post(self.url_element, {'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                                   content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'ENVOI_COMPLET'))

    def test_date_passee_une_nouvelle_date_est_demandee(self):
        Envoi.objects.filter(pk=self.convocation.pk).update(date_envoi=date(2026, 11, 20))
        corps = {'type': 'DOCUMENT', 'reference': 'CONVOCATION'}
        reponse = self.client.post(self.url_element, corps, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DATE_PASSEE'))
        self.assertFalse(self.convocation.elements.exists())
        reponse = self.client.post(self.url_element, {**corps, 'date': '2026-11-29', 'heure': '09:00'},
                                   content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['date'], reponse.json()['heure']),
                         (200, '2026-11-29', '09:00'))

    def test_un_document_ne_va_pas_sur_un_envoi_qui_attend_un_questionnaire(self):
        analyse = Envoi.objects.get(code_plan='ANALYSE_BESOIN')
        reponse = self.client.post(f'/sessions/{self.janvier.pk}/envois/{analyse.pk}/element',
                                   {'type': 'DOCUMENT', 'reference': 'CONVOCATION'}, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ELEMENT_INCOMPATIBLE'))
        reponse = self.client.post(f'/sessions/{self.janvier.pk}/envois/{analyse.pk}/element',
                                   {'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}'},
                                   content_type='application/json')
        self.assertEqual(reponse.status_code, 200)

    def test_regles_convention_contrat_a_l_ajout(self):
        contrat = Envoi.objects.get(code_plan='CONTRAT')  # destinataire : Thomas, particulier
        reponse = self.client.post(f'/sessions/{self.janvier.pk}/envois/{contrat.pk}/element',
                                   {'type': 'DOCUMENT', 'reference': 'CONVENTION'}, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'CONVENTION_PARTICULIER'))

    def test_envoi_programme_a_la_main_n_attend_rien(self):
        Envoi.objects.all().delete()
        self.assertEqual(self.envoi().status_code, 201)
        manuel = Envoi.objects.get()
        reponse = self.client.post(f'/sessions/{self.session.pk}/envois/{manuel.pk}/element',
                                   {'type': 'DOCUMENT', 'reference': 'CONVOCATION'}, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'ENVOI_COMPLET'))

    def test_particulier_ajoute_sans_entreprise_ne_change_pas_les_envois_figes(self):
        nouveau = Apprenant.objects.create(organisme=self.compte.organisme, prenom='Léa', nom='Moreau', email='l@e.fr')
        self.client.post(f'/sessions/{self.janvier.pk}/apprenants/', {'apprenants': [nouveau.pk]},
                         content_type='application/json')
        self.assertEqual(self.convocation.destinataires.count(), 3)  # destinataires figés (décision BA)


class ReportLendemainTests(PlanTypeBase):
    """SCRUM-202 : marque « reporté au lendemain 09:00 » (mention « Date conseillée dépassée ») : posée seulement par
    l'application (création du plan type, déblocage), effacée à tout autre changement de date et au départ."""

    def setUp(self):
        super().setUp()
        lignes = self.tout(self.session)  # session du 03/12 au 05/12/2026 ; « maintenant » : 28/11/2026 10:00
        for ligne in lignes:
            if ligne['code'] == 'PROGRAMME':
                ligne['date'] = '2026-12-01'  # date passée changée à la main : pas un report
        self.assertEqual(self.creer(lignes, self.session).status_code, 201)
        self.envois = {e.code_plan: e for e in self.session.envois.exclude(code_plan='')}

    def test_creation_marque_seulement_les_envois_reportes_au_lendemain(self):
        analyse, evaluation, programme = (self.envois[c] for c in ('ANALYSE_BESOIN', 'EVALUATION', 'PROGRAMME'))
        self.assertEqual((analyse.date_envoi, analyse.heure_envoi, analyse.reporte_lendemain),
                         (date(2026, 11, 29), time(9, 0), True))
        self.assertFalse(evaluation.reporte_lendemain)  # date conseillée à venir : gardée
        self.assertEqual((programme.date_choisie, programme.reporte_lendemain), (True, False))
        donnees = self.client.get(f'/sessions/{self.session.pk}/envois/').json()['envois']
        self.assertTrue(next(e for e in donnees if e['code_plan'] == 'ANALYSE_BESOIN')['reporte_lendemain'])

    def test_modification_a_la_main_efface_la_marque(self):
        analyse = self.envois['ANALYSE_BESOIN']
        self.client.put(f'/sessions/{self.session.pk}/envois/{analyse.pk}/', {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
            'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
            'date': '2026-11-29', 'heure': '09:00', 'mode': 'AUTOMATIQUE'}, content_type='application/json')
        analyse.refresh_from_db()
        self.assertTrue(analyse.reporte_lendemain)  # même date : toujours le report
        self.client.put(f'/sessions/{self.session.pk}/envois/{analyse.pk}/', {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}],
            'destinataires': [{'categorie': 'APPRENANT', 'id': self.sophie.pk}],
            'date': '2026-11-30', 'heure': '09:00', 'mode': 'AUTOMATIQUE'}, content_type='application/json')
        analyse.refresh_from_db()
        self.assertEqual((analyse.date_envoi, analyse.reporte_lendemain), (date(2026, 11, 30), False))

    def test_decalage_scrum_198_efface_la_marque(self):
        analyse, convocation = self.envois['ANALYSE_BESOIN'], self.envois['CONVOCATION']
        reponse = self.client.post(f'/sessions/{self.session.pk}/envois/decaler', {'envois': [
            {'id': analyse.pk, 'date': '2026-12-02', 'heure': '09:00'},
            {'id': convocation.pk, 'date': '2026-11-29', 'heure': '09:00', 'date_choisie': False}]},
            content_type='application/json')
        self.assertEqual(reponse.status_code, 200, reponse.content)
        analyse.refresh_from_db()
        convocation.refresh_from_db()
        self.assertFalse(analyse.reporte_lendemain)
        self.assertTrue(convocation.reporte_lendemain)  # date inchangée : toujours le report

    def test_date_changee_a_l_ajout_du_fichier_efface_la_marque(self):
        analyse, convocation = self.envois['ANALYSE_BESOIN'], self.envois['CONVOCATION']
        url = f'/sessions/{self.session.pk}/envois/{{}}/element'
        self.client.post(url.format(convocation.pk), {'type': 'DOCUMENT', 'reference': 'CONVOCATION'},
                         content_type='application/json')
        convocation.refresh_from_db()
        self.assertTrue(convocation.reporte_lendemain)
        Envoi.objects.filter(pk=analyse.pk).update(date_envoi=date(2026, 11, 27))  # date dépassée entre-temps
        reponse = self.client.post(url.format(analyse.pk), {
            'type': 'QUESTIONNAIRE', 'reference': f'origine-{self.questionnaire.code}', 'date': '2026-12-01', 'heure': '10:00'},
            content_type='application/json')
        self.assertEqual(reponse.status_code, 200, reponse.content)
        analyse.refresh_from_db()
        self.assertFalse(analyse.reporte_lendemain)

    def test_depart_efface_la_marque(self):
        analyse = self.envois['ANALYSE_BESOIN']
        with mock.patch('quali_formation.envois_automatiques.preparer'), \
                mock.patch('quali_formation.envois_automatiques._expedier_tous', return_value=([], [])):
            expedier(analyse)
        analyse.refresh_from_db()
        self.assertEqual((analyse.statut, analyse.reporte_lendemain), (Envoi.Statut.ENVOYE, False))

    def test_envois_existants_marques_par_la_migration(self):
        marquer = import_module('quali_formation.migrations.0057_envoi_reporte_lendemain').marquer_reportes
        Envoi.objects.update(reporte_lendemain=False)
        analyse = self.envois['ANALYSE_BESOIN']
        creation = timezone.localtime(analyse.date_creation, PARIS)
        lendemain = creation.date() + timedelta(days=1)
        reporte = {'date_envoi': lendemain, 'heure_envoi': time(9, 0), 'date_choisie': False,
                   'date_conseillee': creation.date() - timedelta(days=3), 'heure_conseillee': time(9, 0)}
        cas = {'ANALYSE_BESOIN': {}, 'CONVOCATION': {'date_conseillee': lendemain},  # conseillée justement le lendemain
               'DEVIS': {'date_choisie': True}, 'POSITIONNEMENT': {'statut': Envoi.Statut.ENVOYE},
               'ATTESTATION': {'heure_envoi': time(10, 0)}}
        for code, ecart in cas.items():
            Envoi.objects.filter(pk=self.envois[code].pk).update(**{**reporte, **ecart})
        marquer(django_apps, None)
        self.assertEqual(set(Envoi.objects.filter(reporte_lendemain=True).values_list('code_plan', flat=True)),
                         {'ANALYSE_BESOIN'})
