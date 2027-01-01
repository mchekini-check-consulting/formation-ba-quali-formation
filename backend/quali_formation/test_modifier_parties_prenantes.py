"""SCRUM-295 : modifier un apprenant, un formateur, une entreprise cliente ; rattacher un apprenant à une entreprise ;
NDA obligatoire pour un formateur sous-traitant ; supprimer un apprenant rattaché à aucune session."""

from decimal import Decimal
from unittest import mock

from django.test import TestCase
from django.urls import resolve

from quali_formation.models import (
    Apprenant,
    Entreprise,
    Facture,
    Formateur,
    FormateurDocument,
    Formation,
    LigneFacture,
    Session,
)
from quali_formation.tests import connecter, creer_centre

BLOQUE = 'Le domaine « gmial.co » n’existe pas. Vérifiez l’adresse.'


def probleme(email):
    """Annuaire simulé : seul le domaine « gmial.co » n'existe pas."""
    return BLOQUE if email.endswith('@gmial.co') else None


class Base(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.centre = self.compte.organisme
        patch = mock.patch('quali_formation.serializers.probleme_domaine', side_effect=probleme)
        self.probleme = patch.start()
        self.addCleanup(patch.stop)

    def entreprise(self, raison_sociale='DURAND', siret='38945612300034', organisme=None, **champs):
        return Entreprise.objects.create(raison_sociale=raison_sociale, siret=siret, organisme=organisme or self.centre,
                                         adresse='12 rue de la Paix', code_postal='75002', ville='Paris', **champs)

    def apprenant(self, **champs):
        champs = {'prenom': 'Claire', 'nom': 'Martin', 'email': 'claire@exemple.fr', 'statut': 'PARTICULIER',
                  'organisme': self.centre, **champs}
        return Apprenant.objects.create(**champs)

    def session(self, statut=Session.Statut.PREVUE):
        formation = Formation.objects.create(reference=f'FOR-{Formation.objects.count()}', intitule='Excel',
                                             proprietaire=self.compte)
        return Session.tous.create(formation=formation, date_debut='2027-02-01', date_fin='2027-02-02', statut=statut)

    def put(self, url, corps):
        return self.client.put(url, corps, content_type='application/json')


class ModifierApprenantTests(Base):
    def corps(self, **champs):
        return {'prenom': 'Claire', 'nom': 'Martin', 'email': 'claire@exemple.fr', 'statut': 'PARTICULIER', **champs}

    def test_ca1_telephone_modifie_et_enregistre(self):
        claire = self.apprenant()
        reponse = self.put(f'/apprenants/{claire.pk}/', self.corps(telephone='06 12 34 56 78'))
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json()['telephone'], '0612345678')
        claire.refresh_from_db()
        self.assertEqual(claire.telephone, '0612345678')

    def test_ca2_rattacher_changer_et_detacher_une_entreprise(self):
        durand = self.entreprise()
        martin = self.entreprise('MARTIN SA', '38945612300035')
        claire = self.apprenant(entreprise='Ancien texte')
        reponse = self.put(f'/apprenants/{claire.pk}/', self.corps(statut='SALARIE', entreprise_id=durand.pk, poste='RH'))
        self.assertEqual((reponse.status_code, reponse.json()['entreprise'], reponse.json()['entreprise_id']),
                         (200, 'DURAND', durand.pk))
        self.assertEqual(self.client.get('/apprenants/').json()[0]['entreprise'], 'DURAND')  # dans la liste
        self.assertEqual(self.put(f'/apprenants/{claire.pk}/',
                                  self.corps(statut='SALARIE', entreprise_id=martin.pk)).json()['entreprise'], 'MARTIN SA')
        reponse = self.put(f'/apprenants/{claire.pk}/', self.corps(statut='SALARIE', entreprise_id=None))
        self.assertEqual((reponse.json()['entreprise'], reponse.json()['entreprise_id']), ('', None))
        claire.refresh_from_db()
        self.assertEqual((claire.entreprise_cliente, claire.entreprise), (None, ''))  # l'ancien texte ne revient pas

    def test_ancien_texte_entreprise_garde_sans_rattachement(self):
        claire = self.apprenant(entreprise='Ancien texte')
        self.assertEqual(self.put(f'/apprenants/{claire.pk}/', self.corps(telephone='0612345678')).json()['entreprise'],
                         'Ancien texte')

    def test_entreprise_et_poste_oublies_si_plus_salarie(self):
        claire = self.apprenant(statut='SALARIE', entreprise_cliente=self.entreprise(), poste='RH')
        reponse = self.put(f'/apprenants/{claire.pk}/', self.corps(statut='PARTICULIER', entreprise_id=None, poste='RH'))
        self.assertEqual((reponse.json()['entreprise_id'], reponse.json()['poste']), (None, ''))

    def test_entreprise_d_un_autre_centre_refusee(self):
        ailleurs = self.entreprise(organisme=creer_centre('Autre'))
        claire = self.apprenant()
        reponse = self.put(f'/apprenants/{claire.pk}/', self.corps(statut='SALARIE', entreprise_id=ailleurs.pk))
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'ENTREPRISE_INTROUVABLE'))

    def test_ca3_email_modifie_avec_domaine_inexistant_bloque(self):
        claire = self.apprenant()
        reponse = self.put(f'/apprenants/{claire.pk}/', self.corps(email='claire@gmial.co'))
        self.assertEqual((reponse.status_code, reponse.json()), (400, {'email': [BLOQUE]}))
        claire.refresh_from_db()
        self.assertEqual(claire.email, 'claire@exemple.fr')

    def test_email_inchange_non_reverifie(self):
        claire = self.apprenant(email='claire@gmial.co')  # enregistrée avant la vérification
        self.assertEqual(self.put(f'/apprenants/{claire.pk}/', self.corps(email='claire@gmial.co')).status_code, 200)

    def test_champs_obligatoires_et_telephone(self):
        claire = self.apprenant()
        reponse = self.put(f'/apprenants/{claire.pk}/', self.corps(prenom='', telephone='12'))
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(set(reponse.json()), {'prenom', 'telephone'})

    def test_apprenant_d_un_autre_centre_introuvable(self):
        ailleurs = self.apprenant(organisme=creer_centre('Autre'))
        self.assertEqual(self.put(f'/apprenants/{ailleurs.pk}/', self.corps()).status_code, 404)
        self.assertEqual(self.client.delete(f'/apprenants/{ailleurs.pk}/').status_code, 404)
        self.assertTrue(Apprenant.objects.filter(pk=ailleurs.pk).exists())

    def test_compte_sans_centre(self):
        claire = self.apprenant()
        connecter(self.client, email='nouveau@organisme.fr', centre=False)
        self.assertIn(self.client.delete(f'/apprenants/{claire.pk}/').status_code, (403, 404))


class SupprimerApprenantTests(Base):
    def test_ca6_sans_session_supprime(self):
        claire = self.apprenant()
        self.assertEqual(self.client.delete(f'/apprenants/{claire.pk}/').status_code, 204)
        self.assertFalse(Apprenant.objects.filter(pk=claire.pk).exists())

    def test_ca6_avec_sessions_suppression_impossible(self):
        claire = self.apprenant()
        self.session().apprenants.add(claire)
        self.session().apprenants.add(claire)
        reponse = self.client.delete(f'/apprenants/{claire.pk}/')
        self.assertEqual((reponse.status_code, reponse.json()['code'], reponse.json()['detail']),
                         (409, 'APPRENANT_RATTACHE', 'Rattaché à 2 session(s) : suppression impossible.'))
        self.assertTrue(Apprenant.objects.filter(pk=claire.pk).exists())

    def test_seulement_dans_un_brouillon_supprime_et_retire_du_brouillon(self):
        claire = self.apprenant()
        brouillon = self.session(Session.Statut.BROUILLON)
        brouillon.apprenants.add(claire)
        self.assertEqual(self.client.delete(f'/apprenants/{claire.pk}/').status_code, 204)
        self.assertEqual(brouillon.apprenants.count(), 0)

    def test_present_sur_une_facture_suppression_impossible(self):
        claire = self.apprenant()
        session = self.session()
        facture = Facture.objects.create(organisme=self.centre, session=session, type_client='ENTREPRISE',
                                         client_nom='DURAND', total_ht=100, total_ttc=100)
        LigneFacture.objects.create(facture=facture, apprenant=claire, montant_ht=Decimal(100))
        reponse = self.client.delete(f'/apprenants/{claire.pk}/')
        self.assertEqual((reponse.status_code, reponse.json()['detail']),
                         (409, 'Présent sur une facture : suppression impossible.'))
        self.assertTrue(Apprenant.objects.filter(pk=claire.pk).exists())


class ModifierFormateurTests(Base):
    def formateur(self, **champs):
        champs = {'prenom': 'Marc', 'nom': 'Garnier', 'email': 'marc@exemple.fr', 'specialites': 'Bureautique',
                  'organisme': self.centre, **champs}
        return Formateur.objects.create(**champs)

    def corps(self, **champs):
        return {'prenom': 'Marc', 'nom': 'Garnier', 'email': 'marc@exemple.fr', 'specialites': 'Bureautique', **champs}

    def test_fiche_avec_documents(self):
        marc = self.formateur(telephone='0612345678')
        FormateurDocument.objects.create(formateur=marc, type='CV', nom_fichier='cv.pdf', format='pdf', taille=3,
                                         contenu=b'pdf')
        fiche = self.client.get(f'/formateurs/{marc.pk}/').json()
        self.assertEqual((fiche['telephone'], [d['nom_fichier'] for d in fiche['documents']]), ('0612345678', ['cv.pdf']))
        self.assertNotIn('contenu', fiche['documents'][0])

    def test_ca1_telephone_modifie_et_enregistre(self):
        marc = self.formateur()
        reponse = self.put(f'/formateurs/{marc.pk}/', self.corps(telephone='06.12.34.56.78', statut='SALARIE'))
        self.assertEqual((reponse.status_code, reponse.json()['telephone'], reponse.json()['statut']),
                         (200, '0612345678', 'SALARIE'))
        marc.refresh_from_db()
        self.assertEqual(marc.telephone, '0612345678')

    def test_ancien_texte_entreprise_non_touche(self):
        marc = self.formateur(entreprise='Garnier Conseil')
        self.put(f'/formateurs/{marc.pk}/', self.corps(nom='Garnier-Roy'))
        marc.refresh_from_db()
        self.assertEqual((marc.nom, marc.entreprise), ('Garnier-Roy', 'Garnier Conseil'))

    def test_ca4_sous_traitant_sans_nda_ou_nda_incomplet_bloque(self):
        marc = self.formateur()
        for nda, message in (('', 'Le NDA est obligatoire pour un sous-traitant (11 chiffres)'),
                             ('1175654321', 'Le NDA doit contenir 11 chiffres')):
            reponse = self.put(f'/formateurs/{marc.pk}/', self.corps(statut='SOUS_TRAITANT', numero_nda=nda))
            self.assertEqual((reponse.status_code, reponse.json()), (400, {'numero_nda': [message]}))
        marc.refresh_from_db()
        self.assertEqual(marc.statut, '')

    def test_ca4_sous_traitant_avec_nda_accepte_salarie_sans_nda(self):
        marc = self.formateur()
        reponse = self.put(f'/formateurs/{marc.pk}/', self.corps(statut='SOUS_TRAITANT', numero_nda='117 565 432 10'))
        self.assertEqual((reponse.status_code, reponse.json()['numero_nda']), (200, '11756543210'))
        reponse = self.put(f'/formateurs/{marc.pk}/', self.corps(statut='SALARIE', numero_nda='11756543210'))
        self.assertEqual((reponse.status_code, reponse.json()['numero_nda']), (200, ''))

    def test_ca4_creation_sous_traitant_sans_nda_bloquee(self):
        reponse = self.client.post('/formateurs/', self.corps(statut='SOUS_TRAITANT'), content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()),
                         (400, {'numero_nda': ['Le NDA est obligatoire pour un sous-traitant (11 chiffres)']}))

    def test_creation_avec_telephone(self):
        reponse = self.client.post('/formateurs/', self.corps(telephone='06 12 34 56 78'), content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['telephone']), (201, '0612345678'))
        self.assertEqual(self.client.post('/formateurs/', self.corps(telephone='06'),
                                          content_type='application/json').status_code, 400)

    def test_ca3_email_modifie_avec_domaine_inexistant_bloque(self):
        marc = self.formateur()
        reponse = self.put(f'/formateurs/{marc.pk}/', self.corps(email='marc@gmial.co'))
        self.assertEqual((reponse.status_code, reponse.json()), (400, {'email': [BLOQUE]}))

    def test_patch_du_titre_toujours_possible(self):
        marc = self.formateur(specialites='')
        reponse = self.client.patch(f'/formateurs/{marc.pk}/', {'specialites': 'Excel'}, content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['specialites']), (200, 'Excel'))

    def test_formateur_d_un_autre_centre_introuvable(self):
        ailleurs = self.formateur(organisme=creer_centre('Autre'))
        self.assertEqual(self.client.get(f'/formateurs/{ailleurs.pk}/').status_code, 404)
        self.assertEqual(self.put(f'/formateurs/{ailleurs.pk}/', self.corps()).status_code, 404)


class ModifierEntrepriseTests(Base):
    def corps(self, **champs):
        return {'raison_sociale': 'DURAND', 'siret': '38945612300034', 'adresse': '12 rue de la Paix',
                'code_postal': '75002', 'ville': 'Paris', **champs}

    def test_fiche_complete(self):
        durand = self.entreprise(adresse_facturation='1 place du Marché', interlocuteur_prenom='Léa',
                                 interlocuteur_telephone='0612345678')
        fiche = self.client.get(f'/entreprises/fiche/{durand.pk}/').json()
        self.assertEqual((fiche['adresse'], fiche['adresse_facturation_identique'], fiche['adresse_facturation'],
                          fiche['interlocuteur_prenom'], fiche['interlocuteur_telephone']),
                         ('12 rue de la Paix', False, '1 place du Marché', 'Léa', '0612345678'))
        self.assertTrue(self.client.get(f'/entreprises/fiche/{self.entreprise("B", "11111111111111").pk}/')
                        .json()['adresse_facturation_identique'])

    def test_ca1_telephone_de_l_interlocuteur_modifie(self):
        durand = self.entreprise()
        reponse = self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(interlocuteur_telephone='06 12 34 56 78'))
        self.assertEqual((reponse.status_code, reponse.json()['interlocuteur_telephone']), (200, '0612345678'))
        durand.refresh_from_db()
        self.assertEqual(durand.interlocuteur_telephone, '0612345678')

    def test_siret_modifiable_mais_unique_dans_le_centre(self):
        durand = self.entreprise()
        self.entreprise('MARTIN', '11111111111111')
        reponse = self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(siret='111 111 111 11111'))
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'SIRET_DEJA_ENREGISTRE'))
        reponse = self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(siret='22222222222222'))
        self.assertEqual((reponse.status_code, reponse.json()['siret']), (200, '22222222222222'))
        self.assertEqual(self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(siret='22222222222222')).status_code, 200)

    def test_adresse_de_facturation(self):
        durand = self.entreprise(adresse_facturation='1 place du Marché')
        self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(adresse_facturation_identique=True,
                                                                  adresse_facturation='1 place du Marché'))
        durand.refresh_from_db()
        self.assertEqual(durand.adresse_facturation, '')
        reponse = self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(adresse_facturation_identique=False))
        self.assertEqual(reponse.status_code, 400)

    def test_ca3_emails_modifies_verifies_inchanges_non(self):
        durand = self.entreprise(email='contact@gmial.co')
        self.assertEqual(self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(email='contact@gmial.co')).status_code, 200)
        reponse = self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(email='contact@gmial.co',
                                                                          interlocuteur_email='lea@gmial.co'))
        self.assertEqual((reponse.status_code, reponse.json()), (400, {'interlocuteur_email': [BLOQUE]}))
        reponse = self.put(f'/entreprises/fiche/{durand.pk}/', self.corps(email='autre@gmial.co'))
        self.assertEqual((reponse.status_code, reponse.json()), (400, {'email': [BLOQUE]}))

    def test_entreprise_d_un_autre_centre_introuvable(self):
        ailleurs = self.entreprise(organisme=creer_centre('Autre'))
        self.assertEqual(self.client.get(f'/entreprises/fiche/{ailleurs.pk}/').status_code, 404)
        self.assertEqual(self.put(f'/entreprises/fiche/{ailleurs.pk}/', self.corps()).status_code, 404)

    def test_la_recherche_par_siret_reste_disponible(self):
        self.assertEqual(resolve('/entreprises/38945612300034/').route, 'entreprises/<siret:siret>/')
        self.assertEqual(resolve('/entreprises/fiche/12/').route, 'entreprises/fiche/<int:pk>/')
