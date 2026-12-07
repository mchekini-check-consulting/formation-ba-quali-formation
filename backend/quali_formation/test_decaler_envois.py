"""SCRUM-198 « Décaler les envois quand les dates changent » : POST /sessions/<id>/envois/decaler."""

from datetime import date, time

from quali_formation.models import Envoi, Notification
from quali_formation.test_plan_type import PlanTypeBase


class DecalerEnvoisTests(PlanTypeBase):
    def setUp(self):
        super().setUp()
        self.creer(self.tout())
        self.envois = {e.code_plan: e for e in self.janvier.envois.all()}

    def url_decaler(self, session=None):
        return f'/sessions/{(session or self.janvier).pk}/envois/decaler'

    def decaler(self, envois, session=None):
        return self.client.post(self.url_decaler(session), {'envois': envois}, content_type='application/json')

    def changer_dates(self, debut, fin):
        self.janvier.date_debut, self.janvier.date_fin = debut, fin
        self.janvier.save()

    def test_ca3_ca4_seuls_les_envois_coches_prennent_leur_nouvelle_date(self):
        self.changer_dates(date(2027, 1, 11), date(2027, 1, 13))  # début avancé de 7 jours
        convocation, devis = self.envois['CONVOCATION'], self.envois['DEVIS']
        reponse = self.decaler([{'id': convocation.pk, 'date': '2027-01-04', 'heure': '10:00'}])
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(len(reponse.json()['envois']), len(self.envois))
        convocation.refresh_from_db()
        devis.refresh_from_db()
        self.assertEqual((convocation.date_envoi, convocation.heure_envoi), (date(2027, 1, 4), time(10, 0)))
        self.assertEqual(devis.date_envoi, date(2026, 12, 24))  # pas coché : il ne bouge pas
        # La date conseillée suit les nouvelles dates de la session
        self.assertEqual(convocation.date_conseillee, date(2027, 1, 4))
        self.assertEqual(devis.date_conseillee, date(2026, 12, 17))

    def test_ca3_ne_rien_decaler_aucun_envoi_ne_bouge(self):
        avant = list(self.janvier.envois.values_list('date_envoi', 'heure_envoi'))
        self.changer_dates(date(2027, 1, 18), date(2027, 1, 22))
        self.assertEqual(self.decaler([]).status_code, 200)
        self.assertEqual(list(self.janvier.envois.values_list('date_envoi', 'heure_envoi')), avant)
        self.assertEqual(Envoi.objects.get(pk=self.envois['ATTESTATION'].pk).date_conseillee, date(2027, 1, 23))

    def test_envoi_document_a_ajouter_garde_son_etat_et_ses_rappels_repartent(self):
        devis = self.envois['DEVIS']  # sans fichier : « Document à ajouter »
        devis.statut = Envoi.Statut.NON_ENVOYE
        devis.save()
        Notification.objects.create(utilisateur=self.compte, envoi=devis, type=Notification.Type.VEILLE,
                                    echeance=devis.date_programmation, date=devis.date_programmation, texte='Devis')
        self.decaler([{'id': devis.pk, 'date': '2026-12-20', 'heure': '09:00'}])
        devis.refresh_from_db()
        self.assertEqual(devis.attente, Envoi.Attente.DOCUMENT)
        self.assertFalse(devis.elements.exists())
        self.assertEqual((devis.date_envoi, devis.statut), (date(2026, 12, 20), Envoi.Statut.PROGRAMME))
        self.assertFalse(devis.notifications.exists())

    def test_date_passee_refusee_rien_n_est_modifie(self):
        convocation, devis = self.envois['CONVOCATION'], self.envois['DEVIS']
        reponse = self.decaler([{'id': convocation.pk, 'date': '2027-01-05', 'heure': '09:00'},
                                {'id': devis.pk, 'date': '2020-01-01', 'heure': '09:00'}])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DATE_PASSEE'))
        convocation.refresh_from_db()
        self.assertEqual(convocation.date_envoi, date(2027, 1, 11))

    def test_envoi_parti_en_double_ou_d_une_autre_session_refuse(self):
        devis = self.envois['DEVIS']
        un = {'id': devis.pk, 'date': '2026-12-26', 'heure': '09:00'}
        self.assertEqual(self.decaler([un, un]).json()['code'], 'ENVOI_EN_DOUBLE')
        self.assertEqual(self.decaler([un], session=self.session).status_code, 404)
        devis.statut = Envoi.Statut.ENVOYE
        devis.save()
        self.assertEqual(self.decaler([un]).status_code, 409)
        devis.refresh_from_db()
        self.assertEqual(devis.date_envoi, date(2026, 12, 24))

    def test_corps_invalide_400(self):
        self.assertEqual(self.client.post(self.url_decaler(), {}, content_type='application/json').status_code, 400)



class DateChoisieTests(PlanTypeBase):
    """SCRUM-198 (correction) : « Date choisie par vous » retenue sur l'envoi, seulement quand le gestionnaire choisit."""

    def choisies(self, session=None):
        return {e.code_plan or 'LIBRE': e.date_choisie for e in (session or self.janvier).envois.all()}

    def test_plan_type_report_automatique_pas_choisi_date_changee_choisie(self):
        # Session de décembre : l'analyse du besoin (conseillée le 03/11) est reportée au lendemain 09:00
        lignes = self.tout(self.session)
        for ligne in lignes:
            if ligne['code'] == 'CONVOCATION':
                ligne['heure'] = '10:00'  # date changée dans la fenêtre du plan type
        self.assertEqual(self.creer(lignes, self.session).status_code, 201)
        choisies = self.choisies(self.session)
        self.assertFalse(choisies['ANALYSE_BESOIN'])
        self.assertTrue(choisies['CONVOCATION'])
        self.assertEqual(sum(choisies.values()), 1)

    def test_envoi_cree_a_la_main_et_date_modifiee_avec_le_crayon_choisis(self):
        self.assertEqual(self.envoi().status_code, 201)
        self.assertTrue(Envoi.objects.get(code_plan='').date_choisie)
        self.creer(self.tout())
        devis = self.janvier.envois.get(code_plan='DEVIS')
        url = f'/sessions/{self.janvier.pk}/envois/{devis.pk}/'
        corps = {'elements': [{'type': 'DOCUMENT', 'reference': 'PROGRAMME'}],
                 'destinataires': [{'categorie': 'APPRENANT', 'id': self.paul.pk}], 'heure': '09:00', 'mode': 'RAPPEL'}
        # Même date, mode changé : pas un choix de date
        self.assertEqual(self.client.put(url, {**corps, 'date': '2026-12-24'}, content_type='application/json').status_code, 200)
        devis.refresh_from_db()
        self.assertFalse(devis.date_choisie)
        self.client.put(url, {**corps, 'date': '2026-12-26'}, content_type='application/json')
        devis.refresh_from_db()
        self.assertTrue(devis.date_choisie)

    def test_decalage_retient_le_choix_ne_rien_decaler_ne_compte_pas(self):
        self.creer(self.tout())
        convocation, devis = (self.janvier.envois.get(code_plan=c) for c in ('CONVOCATION', 'DEVIS'))
        self.janvier.date_debut = date(2027, 1, 11)
        self.janvier.save()
        self.decaler([])  # « Ne rien décaler »
        self.assertEqual(sum(self.choisies().values()), 0)
        # Date choisie dans la fenêtre de décalage ; report automatique (faux) ; sans indication : inchangée
        self.decaler([{'id': convocation.pk, 'date': '2027-01-05', 'heure': '10:00', 'date_choisie': True},
                      {'id': devis.pk, 'date': '2026-12-17', 'heure': '09:00'}])
        convocation.refresh_from_db()
        devis.refresh_from_db()
        self.assertEqual((convocation.date_choisie, devis.date_choisie), (True, False))
        self.decaler([{'id': convocation.pk, 'date': '2026-12-29', 'heure': '09:00', 'date_choisie': False}])
        convocation.refresh_from_db()
        self.assertFalse(convocation.date_choisie)

    def decaler(self, envois):
        return self.client.post(f'/sessions/{self.janvier.pk}/envois/decaler', {'envois': envois},
                                content_type='application/json')
