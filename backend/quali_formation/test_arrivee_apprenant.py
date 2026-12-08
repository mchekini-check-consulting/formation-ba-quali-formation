"""SCRUM-199 « Apprenant ajouté ou retiré en cours de route » : fenêtre « Que doit recevoir … ? », rappels « À envoyer
vous-même », envoi à part, règles convention / contrat, retrait des envois à venir."""

from datetime import date, time

from django.core import mail
from django.test import override_settings
from django.utils import timezone

from quali_formation.models import Apprenant, Envoi, EnvoiDestinataire, EnvoiElement
from quali_formation.serializers import EnvoiSerializer
from quali_formation.test_plan_type import PlanTypeBase

BOITE = {'default': {'BACKEND': 'django.core.mail.backends.locmem.EmailBackend'}}
DStatut = EnvoiDestinataire.Statut


@override_settings(MAILERS=BOITE, ENVOI_EMAILS_ACTIF=True, ADRESSE_FRONTEND='https://ecran.test')
class ArriveeBase(PlanTypeBase):
    def setUp(self):
        super().setUp()
        org = self.compte.organisme
        org.email_envoi = 'contact@centre.fr'
        org.save()
        self.marc = Apprenant.objects.create(organisme=org, prenom='Marc', nom='Petit', email='marc@exemple.fr',
                                             entreprise_cliente=self.durand)
        self.lea = Apprenant.objects.create(organisme=org, prenom='Léa', nom='Martin', email='lea@exemple.fr')

    def plan(self):
        self.creer(self.tout())
        return {e.code_plan: e for e in self.janvier.envois.all()}

    @staticmethod
    def partir(envoi, echecs=0):
        """L'envoi est parti aux destinataires de sa ligne (`echecs` premiers en échec)."""
        EnvoiElement.objects.get_or_create(envoi=envoi, type='DOCUMENT', reference='CONVOCATION',
                                           defaults={'nom': 'Convocation'})
        envoi.statut, envoi.date_envoi_reelle = Envoi.Statut.ENVOYE, timezone.now()
        envoi.save()
        for i, d in enumerate(envoi.destinataires.all()):
            d.statut = DStatut.ECHEC if i < echecs else DStatut.ENVOYE
            d.date_envoi = envoi.date_envoi_reelle
            d.save()
        return envoi

    def inscrire(self, *apprenants):
        reponse = self.client.post(f'/sessions/{self.janvier.pk}/apprenants/', {'apprenants': [a.pk for a in apprenants]},
                                   content_type='application/json')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return reponse.json()['arrivees']

    def valider(self, apprenant, envoyer=(), a_venir=()):
        return self.client.post(f'/sessions/{self.janvier.pk}/apprenants/{apprenant.pk}/envois',
                                {'envoyer': list(envoyer), 'a_venir': list(a_venir)}, content_type='application/json')

    @staticmethod
    def a_venir(envoi, jour=None, heure=None):
        return {'id': envoi.pk, 'date': (jour or envoi.date_envoi).isoformat(),
                'heure': (heure or envoi.heure_envoi).strftime('%H:%M')}

    @staticmethod
    def destinataires(envoi):
        return {(d.categorie, d.apprenant_id or d.entreprise_id) for d in envoi.destinataires.all()}

    def programmer_a_la_main(self, destinataires, jour='2027-01-05'):
        reponse = self.client.post(f'/sessions/{self.janvier.pk}/envois/', {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVOCATION'}], 'destinataires': destinataires,
            'date': jour, 'heure': '09:00', 'mode': 'AUTOMATIQUE'}, content_type='application/json')
        self.assertEqual(reponse.status_code, 201, reponse.content)
        return Envoi.objects.get(pk=reponse.json()['id'])


class AjoutPlanTypeTests(ArriveeBase):
    def test_ca1_la_fenetre_propose_les_envois_partis_et_a_venir(self):
        envois = self.plan()
        self.partir(envois['PROGRAMME'], echecs=1)
        self.partir(envois['CONVENTION'])
        self.partir(envois['CONTRAT'])
        arrivee = self.inscrire(self.marc)[0]
        self.assertEqual(arrivee['apprenant']['entreprise'], 'Société Durand')
        self.assertTrue(arrivee['convention_recue'])
        partis = {l['nom']: l for l in arrivee['partis']}
        self.assertEqual(set(partis), {'Programme', 'Convention de formation'})  # pas de contrat : il est salarié
        programme = partis['Programme']
        self.assertTrue(programme['possible'])
        self.assertEqual(programme['pour'], 'Marc Petit')
        self.assertEqual(programme['note'], 'Envoyé aux autres avec 1 échec : envoyé quand même à Marc. '
                                            'Son entreprise Société Durand l’a déjà reçu.')
        convention = partis['Convention de formation']
        self.assertFalse(convention['possible'])
        self.assertEqual(convention['note'], 'Déjà reçue par son entreprise Société Durand : rien à envoyer.')
        a_venir = {l['nom'] for l in arrivee['a_venir']}
        self.assertIn('Convocation', a_venir)
        self.assertNotIn('Devis', a_venir)  # sa société Durand est déjà destinataire
        self.assertEqual(arrivee['a_envoyer'], [])
        # « Plus tard » ne fait rien : il n'est encore destinataire de rien
        self.assertNotIn(('APPRENANT', self.marc.pk), self.destinataires(envois['CONVOCATION']))

    def test_ca1_valider_lui_envoie_les_partis_et_l_ajoute_aux_envois_a_venir(self):
        envois = self.plan()
        programme = self.partir(envois['PROGRAMME'], echecs=1)
        reponse = self.valider(self.marc, [programme.pk], [self.a_venir(envois['CONVOCATION'])])
        self.assertEqual(reponse.status_code, 404)  # pas encore inscrit
        self.inscrire(self.marc)
        reponse = self.valider(self.marc, [programme.pk], [self.a_venir(envois['CONVOCATION'])])
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.assertEqual(reponse.json(), {'recus': 1, 'ajoutes': 1})
        self.assertEqual([m.to for m in mail.outbox], [['marc@exemple.fr']])  # à lui seul
        ligne = programme.destinataires.get(apprenant=self.marc)
        self.assertEqual((ligne.statut, ligne.ajoute_apres), (DStatut.ENVOYE, True))
        aussi = EnvoiSerializer(Envoi.objects.get(pk=programme.pk)).data['aussi']
        self.assertEqual(aussi, [{'nom': 'Marc Petit', 'date': timezone.localdate().isoformat()}])
        self.assertIn(('APPRENANT', self.marc.pk), self.destinataires(envois['CONVOCATION']))

    def test_envoi_impossible_sa_ligne_est_en_echec_avec_la_raison(self):
        envois = self.plan()
        programme = self.partir(envois['PROGRAMME'])
        org = self.compte.organisme
        org.email_envoi = ''
        org.save()
        self.inscrire(self.marc)
        self.assertEqual(self.valider(self.marc, [programme.pk]).json(), {'recus': 0, 'ajoutes': 0})
        ligne = programme.destinataires.get(apprenant=self.marc)
        self.assertEqual(ligne.statut, DStatut.ECHEC)
        self.assertIn('Paramètres', ligne.motif_echec)

    def test_ca3_date_changee_envoi_a_part_pour_lui_seul(self):
        envois = self.plan()
        convocation = envois['CONVOCATION']
        self.inscrire(self.marc)
        reponse = self.valider(self.marc, a_venir=[self.a_venir(convocation, date(2027, 1, 12), time(14, 0))])
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.assertNotIn(('APPRENANT', self.marc.pk), self.destinataires(convocation))
        convocation.refresh_from_db()
        self.assertEqual(convocation.date_envoi, date(2027, 1, 11))  # les autres gardent leur date
        a_part = self.janvier.envois.exclude(pk__in=[e.pk for e in envois.values()]).get()
        self.assertEqual((a_part.date_envoi, a_part.heure_envoi, a_part.code_plan), (date(2027, 1, 12), time(14, 0),
                                                                                    'CONVOCATION'))
        self.assertTrue(a_part.date_choisie)
        self.assertEqual(self.destinataires(a_part), {('APPRENANT', self.marc.pk)})

    def test_ca3_date_passee_refusee_rien_n_est_modifie(self):
        envois = self.plan()
        self.inscrire(self.marc)
        reponse = self.valider(self.marc, a_venir=[self.a_venir(envois['CONVOCATION'], date(2026, 11, 1))])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DATE_PASSEE'))
        self.assertNotIn(('APPRENANT', self.marc.pk), self.destinataires(envois['CONVOCATION']))
        self.assertEqual(self.janvier.envois.count(), len(envois))

    def test_ca4_particulier_recoit_le_contrat_pas_la_convention(self):
        envois = self.plan()
        self.partir(envois['CONVENTION'])
        arrivee = self.inscrire(self.lea)[0]
        self.assertFalse(arrivee['convention_recue'])
        self.assertEqual([l['nom'] for l in arrivee['partis']], [])
        a_venir = {l['nom']: l for l in arrivee['a_venir']}
        self.assertIn('Contrat de formation', a_venir)
        self.assertNotIn('Devis', a_venir)  # entreprises seulement
        self.valider(self.lea, a_venir=[self.a_venir(envois['CONTRAT'])])
        self.assertIn(('APPRENANT', self.lea.pk), self.destinataires(envois['CONTRAT']))

    def test_salarie_d_une_nouvelle_entreprise_son_entreprise_est_ajoutee(self):
        envois = self.plan()
        self.marc.entreprise_cliente = self.leroy.__class__.objects.create(
            organisme=self.compte.organisme, raison_sociale='Garage Morel', siret='12345678900099', email='m@morel.fr')
        self.marc.save()
        arrivee = self.inscrire(self.marc)[0]
        devis = {l['nom']: l for l in arrivee['a_venir']}['Devis']
        self.assertEqual(devis['pour'], 'Garage Morel')
        self.valider(self.marc, a_venir=[self.a_venir(envois['DEVIS'])])
        self.assertIn(('ENTREPRISE', self.marc.entreprise_cliente_id), self.destinataires(envois['DEVIS']))

    def test_ca6_aucun_envoi_rien_a_proposer(self):
        arrivee = self.inscrire(self.marc)[0]
        self.assertEqual((arrivee['partis'], arrivee['a_envoyer'], arrivee['a_venir']), ([], [], []))

    def test_controles(self):
        envois = self.plan()
        self.inscrire(self.marc)
        convocation = envois['CONVOCATION']
        double = self.valider(self.marc, [convocation.pk], [self.a_venir(convocation)])
        self.assertEqual((double.status_code, double.json()['code']), (400, 'ENVOI_EN_DOUBLE'))
        pas_parti = self.valider(self.marc, [convocation.pk])
        self.assertEqual((pas_parti.status_code, pas_parti.json()['code']), (409, 'ENVOI_PAS_PARTI'))
        self.partir(convocation)
        deja = self.valider(self.marc, a_venir=[self.a_venir(convocation)])
        self.assertEqual((deja.status_code, deja.json()['code']), (409, 'ENVOI_DEJA_PARTI'))
        self.assertEqual(self.valider(self.marc, {'x': 1}).status_code, 400)


class AjoutEnvoisALaMainTests(ArriveeBase):
    def test_ca2_rappel_des_envois_partis_et_ajout_automatique_aux_envois_a_venir(self):
        parti = self.partir(self.programmer_a_la_main([{'categorie': 'APPRENANT', 'id': self.sophie.pk}]))
        a_venir = self.programmer_a_la_main([{'categorie': 'APPRENANT', 'id': self.paul.pk}])
        self.janvier.formateurs.set([self.nadia])
        formateur = self.programmer_a_la_main([{'categorie': 'FORMATEUR', 'id': self.nadia.pk}])
        arrivee = self.inscrire(self.marc)[0]
        self.assertEqual([(l['id'], l['nom']) for l in arrivee['a_envoyer']], [(parti.pk, 'Convocation')])
        self.assertEqual([(l['id'], l['ajoute']) for l in arrivee['a_venir']], [(a_venir.pk, True)])
        self.assertIn(('APPRENANT', self.marc.pk), self.destinataires(a_venir))  # dès l'inscription
        self.assertNotIn(('APPRENANT', self.marc.pk), self.destinataires(formateur))
        rappel = parti.destinataires.get(apprenant=self.marc)
        self.assertEqual(rappel.statut, DStatut.A_ENVOYER)
        self.assertEqual(len(mail.outbox), 0)  # rien ne part
        donnees = EnvoiSerializer(Envoi.objects.get(pk=parti.pk)).data
        self.assertEqual(donnees['a_envoyer'], [{'id': rappel.pk, 'categorie': 'APPRENANT', 'personne': self.marc.pk,
                                                 'nom': 'Marc Petit'}])
        self.assertNotIn('Marc Petit', [d['nom'] for d in donnees['destinataires']])

    def test_envoyer_depuis_la_fenetre_destinataires_le_rappel_disparait(self):
        parti = self.partir(self.programmer_a_la_main([{'categorie': 'APPRENANT', 'id': self.sophie.pk}]))
        self.inscrire(self.marc)
        rappel = parti.destinataires.get(apprenant=self.marc)
        lignes = self.client.get(f'/sessions/{self.janvier.pk}/envois/{parti.pk}/destinataires/').json()['destinataires']
        self.assertEqual([(d['nom'], d['etat']) for d in lignes if d['id'] == rappel.pk], [('Marc Petit', 'A_ENVOYER')])
        url = f'/sessions/{self.janvier.pk}/envois/{parti.pk}/destinataires/{rappel.pk}/envoyer'
        reponse = self.client.post(url)
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.assertEqual(reponse.json()['a_envoyer'], [])
        self.assertEqual([m.to for m in mail.outbox], [['marc@exemple.fr']])  # à lui seul
        rappel.refresh_from_db()
        self.assertEqual(rappel.statut, DStatut.ENVOYE)
        self.assertEqual(reponse.json()['aussi'], [{'nom': 'Marc Petit', 'date': timezone.localdate().isoformat()}])
        self.assertEqual(self.client.post(url).status_code, 409)
        self.assertEqual(self.client.post(f'/sessions/{self.janvier.pk}/envois/{parti.pk}/destinataires/0/envoyer')
                         .status_code, 404)

    def test_envoyer_impossible_le_rappel_reste(self):
        parti = self.partir(self.programmer_a_la_main([{'categorie': 'APPRENANT', 'id': self.sophie.pk}]))
        self.inscrire(self.marc)
        org = self.compte.organisme
        org.email_envoi = ''
        org.save()
        rappel = parti.destinataires.get(apprenant=self.marc)
        reponse = self.client.post(f'/sessions/{self.janvier.pk}/envois/{parti.pk}/destinataires/{rappel.pk}/envoyer')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ENVOI_IMPOSSIBLE'))
        rappel.refresh_from_db()
        self.assertEqual(rappel.statut, DStatut.A_ENVOYER)

    def test_rappel_aussi_pour_l_entreprise_du_salarie(self):
        self.marc.entreprise_cliente = self.leroy.__class__.objects.create(
            organisme=self.compte.organisme, raison_sociale='Garage Morel', siret='12345678900099', email='m@morel.fr')
        self.marc.save()
        convention = self.client.post(f'/sessions/{self.janvier.pk}/envois/', {
            'elements': [{'type': 'DOCUMENT', 'reference': 'CONVENTION'}],
            'destinataires': [{'categorie': 'ENTREPRISE', 'id': self.leroy.pk}],
            'date': '2027-01-05', 'heure': '09:00', 'mode': 'AUTOMATIQUE'}, content_type='application/json')
        parti = self.partir(Envoi.objects.get(pk=convention.json()['id']))
        arrivee = self.inscrire(self.marc)[0]
        self.assertEqual([(l['nom'], l['pour']) for l in arrivee['a_envoyer']], [('Convention de formation + Convocation', 'Garage Morel')])
        rappel = parti.destinataires.get(entreprise=self.marc.entreprise_cliente)
        self.assertEqual(rappel.statut, DStatut.A_ENVOYER)
        donnees = EnvoiSerializer(Envoi.objects.get(pk=parti.pk)).data
        self.assertEqual(donnees['a_envoyer'], [{'id': rappel.pk, 'categorie': 'ENTREPRISE',
                                                 'personne': self.marc.entreprise_cliente_id, 'nom': 'Garage Morel'}])
        # Retrait du salarié : son entreprise quitte la session, le rappel n'a plus d'objet
        self.client.delete(f'/sessions/{self.janvier.pk}/apprenants/{self.marc.pk}/')
        self.assertFalse(parti.destinataires.filter(entreprise=self.marc.entreprise_cliente).exists())

    def test_ca3_date_changee_il_passe_dans_un_envoi_a_part(self):
        a_venir = self.programmer_a_la_main([{'categorie': 'APPRENANT', 'id': self.sophie.pk}])
        self.inscrire(self.marc)
        reponse = self.valider(self.marc, a_venir=[self.a_venir(a_venir, date(2027, 1, 6))])
        self.assertEqual(reponse.json(), {'recus': 0, 'ajoutes': 1})
        self.assertEqual(self.destinataires(a_venir), {('APPRENANT', self.sophie.pk)})
        a_part = self.janvier.envois.exclude(pk=a_venir.pk).get()
        self.assertEqual((a_part.date_envoi, a_part.code_plan), (date(2027, 1, 6), ''))
        self.assertEqual(self.destinataires(a_part), {('APPRENANT', self.marc.pk)})
        self.assertEqual(list(a_part.elements.values_list('reference', flat=True)), ['CONVOCATION'])


class RetraitTests(ArriveeBase):
    def url_retrait(self, apprenant):
        return f'/sessions/{self.janvier.pk}/apprenants/{apprenant.pk}/retrait'

    def retirer(self, apprenant):
        return self.client.delete(f'/sessions/{self.janvier.pk}/apprenants/{apprenant.pk}/')

    def test_ca5_retire_des_envois_a_venir_avec_son_entreprise(self):
        envois = self.plan()
        recu = self.partir(envois['PROGRAMME'])
        seul = self.programmer_a_la_main([{'categorie': 'APPRENANT', 'id': self.paul.pk}])
        apercu = self.client.get(self.url_retrait(self.paul)).json()
        # Analyse, Règlement, Convocation, Positionnement, Évaluation, Satisfactions, Attestation + l'envoi à la main
        self.assertEqual(apercu['envois'], 9)
        self.assertEqual(apercu['supprimes'], 1)
        self.assertEqual(apercu['entreprise'], {'nom': 'Société Durand', 'envois': 5})
        self.assertEqual(apercu['recus'], 1)
        reponse = self.retirer(self.paul)
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json()['retrait'], apercu)
        self.assertFalse(Envoi.objects.filter(pk=seul.pk).exists())
        for envoi in self.janvier.envois.exclude(statut=Envoi.Statut.ENVOYE):
            self.assertNotIn(('APPRENANT', self.paul.pk), self.destinataires(envoi))
            self.assertNotIn(('ENTREPRISE', self.durand.pk), self.destinataires(envoi))
        # Les documents déjà reçus restent dans l'historique
        self.assertIn(('APPRENANT', self.paul.pk), self.destinataires(recu))

    def test_envoi_du_plan_type_sans_destinataire_devient_bloque(self):
        envois = self.plan()
        self.retirer(self.sophie)
        apercu = self.client.get(self.url_retrait(self.paul)).json()
        self.assertEqual((apercu['bloques'], apercu['supprimes']), (2, 0))  # devis, convention
        self.retirer(self.paul)
        convention = Envoi.objects.get(pk=envois['CONVENTION'].pk)
        self.assertEqual(convention.motif_blocage, 'Aucune entreprise dans la session')
        self.assertFalse(convention.destinataires.exists())
        # Déblocage à la prochaine inscription (SCRUM-202)
        self.inscrire(self.marc)
        convention.refresh_from_db()
        self.assertEqual(convention.motif_blocage, '')
        self.assertEqual(self.destinataires(convention), {('ENTREPRISE', self.durand.pk)})

    def test_envoi_a_part_supprime_et_rappel_retire(self):
        envois = self.plan()
        parti = self.partir(self.programmer_a_la_main([{'categorie': 'APPRENANT', 'id': self.sophie.pk}]))
        self.inscrire(self.marc)
        self.valider(self.marc, a_venir=[self.a_venir(envois['CONVOCATION'], date(2027, 1, 12))])
        apercu = self.client.get(self.url_retrait(self.marc)).json()
        self.assertEqual((apercu['envois'], apercu['supprimes'], apercu['entreprise']), (1, 1, None))  # Paul reste
        self.retirer(self.marc)
        self.assertEqual(self.janvier.envois.count(), len(envois) + 1)
        self.assertFalse(parti.destinataires.filter(apprenant=self.marc).exists())

    def test_apercu_apprenant_pas_inscrit(self):
        self.assertEqual(self.client.get(self.url_retrait(self.marc)).status_code, 404)
