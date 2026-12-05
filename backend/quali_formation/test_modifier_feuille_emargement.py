"""SCRUM-266 (E11) « Modifier la feuille d'émargement » : retirer ou ajouter un apprenant, changer de formateur
(RG-E43 à RG-E46, RG-E48). L'heure est simulée (emargement.maintenant) ; e-mails dans la boîte de test."""

import json
from datetime import date
from unittest import mock

from django.core import mail
from django.test import Client, override_settings
from django.utils import timezone

from quali_formation import emargement
from quali_formation.models import (
    Apprenant,
    Entreprise,
    FeuilleEmargement,
    Formateur,
    ModificationEmargement,
)
from quali_formation.test_emargement import LUNDI, SIGNATURE, Base, a
from quali_formation.tests import connecter

MARDI = date(2026, 12, 8)


@override_settings(VERIFICATION_DOMAINE_EMAIL=False)
class ModifierBase(Base):
    def url(self, feuille, suite=''):
        return f'/sessions/{self.session.pk}/emargement/{feuille.pk}/{suite}'

    def retirer(self, feuille, apprenant, client=None):
        return (client or self.client).post(self.url(feuille, f'apprenants/{apprenant.pk}/retirer'))

    def ajouter(self, feuille, **donnees):
        return self.client.post(self.url(feuille, 'apprenants/'), json.dumps(donnees), content_type='application/json')

    def changer(self, feuille, **donnees):
        return self.client.post(self.url(feuille, 'formateur/'), json.dumps(donnees), content_type='application/json')

    def detail(self, feuille):
        return self.client.get(self.url(feuille)).json()

    def noms(self, feuille):
        return [ap['nom'] for ap in self.detail(feuille)['apprenants']]

    def lancer_feuille(self, feuille):
        FeuilleEmargement.objects.filter(pk=feuille.pk).update(ouverte_le=timezone.now(), signature_formateur=SIGNATURE)


class RetirerTests(ModifierBase):
    def test_ca1_retirer_un_apprenant_il_disparait_de_la_feuille(self):
        feuille = self.feuille()
        reponse = self.retirer(feuille, self.paul)
        self.assertEqual((reponse.status_code, reponse.json()['message']), (200, 'Paul Garnier a été retiré de la feuille.'))
        self.assertEqual(self.noms(feuille), ['Inès Moreau'])
        self.assertEqual(self.detail(feuille)['attendus'], 1)
        self.assertEqual(self.noms(self.feuille(MARDI)), ['Paul Garnier', 'Inès Moreau'])  # seulement cette feuille
        self.assertTrue(self.session.apprenants.filter(pk=self.paul.pk).exists())  # toujours inscrit

    def test_ca2_impossible_s_il_ne_reste_qu_un_apprenant_ou_s_il_a_signe(self):
        feuille = self.feuille()
        self.retirer(feuille, self.paul)
        reponse = self.retirer(feuille, self.ines)
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, 'Gardez au moins un apprenant sur la feuille.'))
        with mock.patch('quali_formation.emargement_feuille.a_signe', return_value=True):
            reponse = self.retirer(self.feuille(MARDI), self.paul)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'DEJA_SIGNE'))
        self.assertEqual(self.retirer(feuille, self.paul).status_code, 404)  # déjà retiré

    def test_ca2_ca9_impossible_sur_une_feuille_cloturee_ou_non_emargee(self):
        feuille = self.feuille()
        FeuilleEmargement.objects.filter(pk=feuille.pk).update(ouverte_le=timezone.now(), cloturee_le=timezone.now())
        self.assertEqual(self.retirer(feuille, self.paul).json()['code'], 'FEUILLE_NON_MODIFIABLE')
        self.assertEqual(self.ajouter(feuille, apprenant=self.paul.pk).json()['code'], 'FEUILLE_NON_MODIFIABLE')
        self.assertEqual(self.changer(feuille, formateur=self.zoe.pk).json()['code'], 'FEUILLE_NON_MODIFIABLE')
        self.assertEqual(self.detail(feuille)['modifiable'], {'apprenants': False, 'formateur': False, 'modele': False, 'horaires': False})
        self.heure(a(LUNDI, 12, 30))
        non_emargee = self.feuille()
        FeuilleEmargement.objects.filter(pk=non_emargee.pk).update(ouverte_le=None, cloturee_le=None)
        self.assertEqual(self.detail(non_emargee)['statut'], 'NON_EMARGEE')
        self.assertEqual(self.retirer(non_emargee, self.paul).json()['code'], 'FEUILLE_NON_MODIFIABLE')


class AjouterTests(ModifierBase):
    def test_ca3_ajouter_un_apprenant_deja_inscrit_le_remet_sur_la_feuille(self):
        feuille = self.feuille()
        self.retirer(feuille, self.paul)
        reponse = self.ajouter(feuille, apprenant=self.paul.pk)
        self.assertEqual(reponse.json()['message'], 'Paul Garnier a été ajouté à la feuille.')
        self.assertEqual(self.noms(feuille), ['Paul Garnier', 'Inès Moreau'])
        self.assertEqual(self.ajouter(feuille, apprenant=self.paul.pk).status_code, 409)

    def test_ca4_non_inscrit_inscrit_a_la_session_et_sur_les_autres_feuilles_non_cloturees(self):
        lea = Apprenant.objects.create(organisme=self.org, prenom='Léa', nom='Durand', email='lea@exemple.fr')
        feuille = self.feuille()
        reponse = self.ajouter(feuille, apprenant=lea.pk)
        self.assertEqual(reponse.json()['message'], 'Léa Durand a été inscrit à la session et ajouté à la feuille.')
        self.assertTrue(self.session.apprenants.filter(pk=lea.pk).exists())
        self.assertIn('Léa Durand', self.noms(self.feuille(MARDI)))
        self.assertEqual(len(mail.outbox), 0)  # inscription simple, sans document (décision BA)

    def test_recherche_2_lettres_hors_feuille_avec_inscrit_ou_non(self):
        Apprenant.objects.create(organisme=self.org, prenom='Léa', nom='Durand', email='lea@exemple.fr')
        feuille = self.feuille()
        self.retirer(feuille, self.paul)
        chercher = lambda q: self.client.get(self.url(feuille, 'apprenants/'), {'q': q}).json()['apprenants']
        self.assertEqual(chercher('l'), [])
        self.assertEqual([(x['nom'], x['inscrit']) for x in chercher('lea')], [('Léa Durand', False)])
        self.assertEqual([(x['nom'], x['inscrit'], x['detail']) for x in chercher('garnier paul')],
                         [('Paul Garnier', True, 'Particulier')])
        self.assertEqual(chercher('moreau'), [])  # déjà sur la feuille
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        self.assertEqual(autre.get(self.url(feuille, 'apprenants/'), {'q': 'lea'}).status_code, 404)

    def test_ca5_creer_une_personne_exige_un_email_valide(self):
        feuille = self.feuille()
        for creer, message in (({'nom_complet': 'Julie Martin', 'email': 'pas-un-email'},
                                'Indiquez un e-mail valide : l’apprenant en a besoin pour signer.'),
                               ({'nom_complet': 'Julie Martin', 'email': ''},
                                'Indiquez un e-mail valide : l’apprenant en a besoin pour signer.'),
                               ({'nom_complet': 'Julie', 'email': 'julie@exemple.fr'}, 'Indiquez le prénom et le nom.')):
            with self.subTest(creer):
                self.assertEqual(self.ajouter(feuille, creer=creer).json()['detail'], message)
        cobalt = Entreprise.objects.create(organisme=self.org, raison_sociale='Cobalt', siret='98765432100021')
        reponse = self.ajouter(feuille, creer={'nom_complet': 'julie de la tour', 'email': 'Julie@Exemple.fr',
                                               'entreprise': cobalt.pk})
        self.assertEqual(reponse.json()['message'], 'Julie De La Tour a été inscrit à la session et ajouté à la feuille.')
        julie = Apprenant.objects.get(email='julie@exemple.fr')
        self.assertEqual((julie.prenom, julie.nom, julie.statut, julie.entreprise_cliente, julie.organisme),
                         ('Julie', 'De La Tour', 'SALARIE', cobalt, self.org))
        self.assertIn('Julie De La Tour', self.noms(self.feuille(MARDI)))

    @override_settings(VERIFICATION_DOMAINE_EMAIL=True)
    def test_ca5_domaine_verifie_comme_les_fiches(self):
        with mock.patch('quali_formation.emargement_feuille.probleme_domaine', return_value='Ce domaine n’existe pas.'):
            reponse = self.ajouter(self.feuille(), creer={'nom_complet': 'Julie Martin', 'email': 'julie@inconnu.zz'})
        self.assertEqual((reponse.status_code, reponse.json()['detail']), (400, 'Ce domaine n’existe pas.'))

    def test_session_complete_refus(self):
        self.session.nombre_places = 2
        self.session.save()
        lea = Apprenant.objects.create(organisme=self.org, prenom='Léa', nom='Durand', email='lea@exemple.fr')
        reponse = self.ajouter(self.feuille(), apprenant=lea.pk)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'SESSION_COMPLETE'))
        self.assertIn('La session est complète (2 places)', reponse.json()['detail'])
        reponse = self.ajouter(self.feuille(), creer={'nom_complet': 'Julie Martin', 'email': 'julie@exemple.fr'})
        self.assertEqual(reponse.json()['code'], 'SESSION_COMPLETE')
        self.assertFalse(Apprenant.objects.filter(email='julie@exemple.fr').exists())

    def test_apprenant_ou_entreprise_d_un_autre_centre(self):
        autre_org = connecter(Client(), 'autre@organisme-b.fr').organisme
        etranger = Apprenant.objects.create(organisme=autre_org, prenom='Max', nom='Roy', email='max@exemple.fr')
        self.assertEqual(self.ajouter(self.feuille(), apprenant=etranger.pk).status_code, 404)
        entreprise = Entreprise.objects.create(organisme=autre_org, raison_sociale='Autre', siret='98765432100099')
        reponse = self.ajouter(self.feuille(), creer={'nom_complet': 'Julie Martin', 'email': 'julie@exemple.fr',
                                                      'entreprise': entreprise.pk})
        self.assertEqual(reponse.json()['code'], 'ENTREPRISE_INTROUVABLE')


class FormateurTests(ModifierBase):
    def test_ca6_ca8_changer_de_formateur_seulement_a_venir_ou_a_lancer(self):
        feuille = self.feuille()
        self.assertEqual(self.detail(feuille)['modifiable'], {'apprenants': True, 'formateur': True, 'modele': True, 'horaires': True})
        self.lancer_feuille(feuille)
        self.assertEqual(self.detail(feuille)['modifiable'], {'apprenants': True, 'formateur': False, 'modele': False, 'horaires': False})
        self.assertEqual(self.changer(feuille, formateur=self.zoe.pk).json()['code'], 'FEUILLE_NON_MODIFIABLE')
        self.assertEqual(self.client.get(self.url(feuille, 'formateur/'), {'q': 'zo'}).status_code, 400)
        # CA8 : en cours, on retire et on ajoute encore un apprenant
        self.assertEqual(self.retirer(feuille, self.paul).status_code, 200)
        self.assertEqual(self.ajouter(feuille, apprenant=self.paul.pk).status_code, 200)

    def test_ca7_le_remplacant_recoit_un_lien_pour_cette_seule_demi_journee(self):
        feuille = self.feuille()
        hugo = Formateur.objects.create(organisme=self.org, prenom='Hugo', nom='Petit', email='hugo@exemple.fr')
        self.assertEqual([f['nom'] for f in self.client.get(self.url(feuille, 'formateur/'), {'q': 'pe'}).json()['formateurs']],
                         ['Hugo Petit'])
        reponse = self.changer(feuille, formateur=hugo.pk)
        self.assertEqual(reponse.json()['message'], 'Hugo Petit assure cette demi-journée. Son lien pour cette '
                                                    'demi-journée lui a été envoyé.')
        detail = self.detail(feuille)
        self.assertEqual((detail['formateur'], detail['remplacant']), ('Hugo Petit', True))
        (email,) = mail.outbox
        self.assertEqual(email.to, ['hugo@exemple.fr'])
        self.assertIn('Il ne vaut que pour cette demi-journée, jusqu’au 07/12/2026.', email.body)
        lien = email.body.split('/emargement/formateur/')[1].split()[0]
        ecran = Client().get(f'/emargement/formateur/{lien}/').json()
        self.assertEqual([f['id'] for f in ecran['feuilles']], [feuille.pk])  # seulement cette demi-journée
        self.assertEqual(Client().get(f'/emargement/formateur/{lien}/feuilles/{self.feuille(MARDI).pk}/').status_code, 404)
        self.heure(a(MARDI, 8))
        self.assertEqual(Client().get(f'/emargement/formateur/{lien}/').status_code, 404)  # plus valable le lendemain

    def test_ca7_le_formateur_prevu_ne_peut_plus_la_lancer(self):
        self.heure(a(LUNDI, 9))
        feuille = self.feuille()
        prevu = emargement.lien_formateur(self.session, self.nadia)
        self.changer(feuille, formateur=self.zoe.pk)
        ecran = Client().get(f'/emargement/formateur/{prevu}/').json()
        self.assertNotIn(feuille.pk, [f['id'] for f in ecran['feuilles']])
        reponse = Client().post(f'/emargement/formateur/{prevu}/feuilles/{feuille.pk}/lancer',
                                json.dumps({'signature': SIGNATURE}), content_type='application/json')
        self.assertEqual(reponse.status_code, 404)
        remplacant = emargement.lien_formateur(self.session, self.zoe, feuille)
        reponse = Client().post(f'/emargement/formateur/{remplacant}/feuilles/{feuille.pk}/lancer',
                                json.dumps({'signature': SIGNATURE}), content_type='application/json')
        self.assertEqual(reponse.status_code, 200)

    def test_le_remplacant_reste_et_on_peut_revenir_au_formateur_prevu(self):
        feuille = self.feuille()
        self.changer(feuille, formateur=self.zoe.pk)
        self.assertEqual(self.lister()[0]['formateur'], 'Zoé Vidal')  # la mise à jour automatique n'y touche plus
        self.assertEqual(self.changer(feuille, formateur=self.zoe.pk).status_code, 409)
        reponse = self.changer(feuille, formateur=self.nadia.pk)
        self.assertEqual(reponse.json()['message'], 'Nadia Benali assure cette demi-journée.')
        self.assertFalse(self.detail(feuille)['remplacant'])

    def test_creer_un_formateur_avec_email_obligatoire(self):
        feuille = self.feuille()
        self.assertEqual(self.changer(feuille, creer={'nom_complet': 'Hugo Petit', 'email': ''}).json()['detail'],
                         'Indiquez un e-mail valide : le formateur en a besoin pour recevoir son lien.')
        reponse = self.changer(feuille, creer={'nom_complet': 'Hugo Petit', 'email': 'hugo@exemple.fr'})
        self.assertEqual(reponse.status_code, 200)
        hugo = Formateur.objects.get(email='hugo@exemple.fr')
        self.assertEqual((hugo.organisme, self.detail(feuille)['formateur']), (self.org, 'Hugo Petit'))
        self.assertFalse(self.session.formateurs.filter(pk=hugo.pk).exists())  # pour cette demi-journée seulement
        self.assertIsNotNone(self.detail(feuille)['chemin_remplacant'])


class SuiviEtDroitsTests(ModifierBase):
    def test_ca10_chaque_modification_est_tracee_qui_et_quand(self):
        self.compte.prenom, self.compte.nom = 'Camille', 'Leroy'
        self.compte.save()
        feuille = self.feuille()
        self.retirer(feuille, self.paul)
        self.ajouter(feuille, apprenant=self.paul.pk)
        self.changer(feuille, formateur=self.zoe.pk)
        modifications = self.detail(feuille)['modifications']
        self.assertEqual([m['texte'] for m in modifications], ['Paul Garnier · retiré de la feuille',
                                                                'Paul Garnier · remis sur la feuille',
                                                                'Zoé Vidal · formateur changé pour cette demi-journée'])
        self.assertEqual({m['par'] for m in modifications}, {'Camille Leroy'})
        self.assertEqual(ModificationEmargement.objects.filter(feuille=feuille, par=self.compte).count(), 3)

    def test_ca11_l_ecran_formateur_ne_propose_aucune_modification(self):
        feuille = self.feuille()
        lien = emargement.lien_formateur(self.session, self.nadia)
        vue = Client().get(f'/emargement/formateur/{lien}/feuilles/{feuille.pk}/').json()
        self.assertNotIn('modifiable', vue)
        self.assertNotIn('modifications', vue)
        # Sans compte, aucune route de modification
        self.assertEqual(self.retirer(feuille, self.paul, client=Client()).status_code, 401)

    def test_autre_centre_404_et_rien_dans_les_journaux(self):
        feuille = self.feuille()
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        self.assertEqual(self.retirer(feuille, self.paul, client=autre).status_code, 404)
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.retirer(feuille, self.paul)
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        self.assertNotIn('Garnier', journal)
        self.assertIn('Apprenant retiré de la feuille', journal)
