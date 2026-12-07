"""SCRUM-262 « Envoyer un document pour signature depuis la Bibliothèque » : préparation de la fenêtre, envoi (un
exemplaire par personne, signature groupée de l'organisme), « Compléter », liste de la Session. Yousign est simulé :
aucun appel réseau."""

import json
from datetime import date, timedelta
from unittest import mock

from django.test import Client, SimpleTestCase, TestCase
from django.utils import timezone

from quali_formation import signatures
from quali_formation.emargement import synchroniser
from quali_formation.models import (
    Apprenant,
    DemandeSignature,
    Entreprise,
    Formateur,
    Formation,
    ModeleFormation,
    ModeleGenerique,
    Session,
    TypeModele,
)
from quali_formation.signatures import ancrer
from quali_formation.tests import connecter
from quali_formation.yousign import YousignIndisponible

REGLAGE = {'signataires': ['entreprise', 'organisme'], 'ordre': 'libre', 'verification': 'email',
           'expiration_jours': 14, 'relance_jours': 3}


def zones(*roles):
    blocs = ''.join(f'<div class="sgb"><p class="sgt">{r}</p><p class="sgw">x</p><p class="sgl">Signature</p></div>'
                    for r in roles)
    return f'<div class="sigz" data-signataires="{",".join(roles)}" data-ordre="libre"><div class="sigz-g">{blocs}</div></div>'


class FauxYousign:
    """Remplace client_yousign.creer_demande : retient chaque demande (nom, documents, signataires, réglages)."""

    def __init__(self, erreur=None):
        self.demandes = []
        self.erreur = erreur

    def __call__(self, nom, documents, signataires, reglages):
        if self.erreur:
            raise self.erreur
        self.demandes.append({'nom': nom, 'documents': documents, 'signataires': signataires, 'reglages': reglages})
        return f'00000000-0000-4000-8000-{len(self.demandes):012d}'


class Base(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.compte.prenom, self.compte.nom = 'Camille', 'Leroy'
        self.compte.save()
        self.org = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='Management d’équipe',
                                                  proprietaire=self.compte)
        self.cobalt = Entreprise.objects.create(organisme=self.org, raison_sociale='Cobalt Industrie',
                                                siret='98765432100021', interlocuteur_prenom='Julie',
                                                interlocuteur_nom='Roux', interlocuteur_email='julie@cobalt.fr')
        self.lucas = self.apprenant('Lucas', 'Petit', entreprise=self.cobalt)
        self.paul = self.apprenant('Paul', 'Garnier')
        self.session = self.nouvelle_session(self.formation, [self.lucas, self.paul])
        self.faux = FauxYousign()
        patch = mock.patch.object(signatures.client_yousign, 'creer_demande', self.faux)
        patch.start()
        self.addCleanup(patch.stop)

    def apprenant(self, prenom, nom, entreprise=None, email=None, telephone=''):
        return Apprenant.objects.create(organisme=self.org, prenom=prenom, nom=nom, telephone=telephone,
                                        email=f'{prenom.lower()}@exemple.fr' if email is None else email,
                                        entreprise_cliente=entreprise)

    @staticmethod
    def nouvelle_session(formation, apprenants, fin=None):
        fin = fin or timezone.localdate() + timedelta(days=10)
        session = Session.objects.create(formation=formation, date_debut=fin - timedelta(days=1), date_fin=fin)
        session.apprenants.add(*apprenants)
        return session

    @staticmethod
    def session_terminee(formation, apprenants):
        """Session finie aujourd'hui dont toutes les demi-journées sont clôturées : le certificat et l'attestation
        peuvent partir (SCRUM-274, RG-E33), quel que soit le jour où le test tourne."""
        session = Base.nouvelle_session(formation, apprenants, fin=timezone.localdate())
        synchroniser(session)
        maintenant = timezone.now()
        session.feuilles_emargement.update(ouverte_le=maintenant, cloturee_le=maintenant)
        return session

    def signer(self, type_modele, reglage):
        roles = reglage['signataires']
        ModeleGenerique.objects.update_or_create(proprietaire=self.compte, type=type_modele, defaults={
            'contenu': f'<h1>{type_modele}</h1><p>{{{{apprenant_prenom}}}} {{{{client_nom}}}}</p>{zones(*roles)}',
            'statut': ModeleGenerique.Statut.PERSONNALISE, 'signature': reglage})

    def preparer(self, reference='CONVENTION', **parametres):
        reponse = self.client.get('/signatures/preparer', {'reference': reference, **parametres})
        self.assertEqual(reponse.status_code, 200, reponse.content)
        return reponse.json()

    def envoyer(self, **donnees):
        corps = {'reference': 'CONVENTION', 'session': self.session.pk, 'personnes': [f'entreprise-{self.cobalt.pk}'],
                 'reglages': {'verification': 'email', 'expiration_jours': 14, 'relance_jours': 3}, **donnees}
        return self.client.post('/signatures/', json.dumps(corps), content_type='application/json')


class PreparerTests(Base):
    def test_ca4_convention_les_entreprises_de_la_session_et_la_version_qui_part(self):
        self.signer(TypeModele.CONVENTION, REGLAGE)
        fenetre = self.preparer()
        self.assertEqual((fenetre['document']['nom'], fenetre['version']), ('Convention de formation', 'Personnalisé'))
        self.assertEqual([p['nom'] for p in fenetre['personnes']], ['Cobalt Industrie'])
        self.assertEqual(fenetre['personnes'][0]['detail'], '1 apprenant · envoyée à son signataire')
        self.assertEqual((fenetre['signataires'], fenetre['ordre'], fenetre['blocage']),
                         (['entreprise', 'organisme'], 'libre', None))
        self.assertEqual(fenetre['reglages'], {'verification': 'email', 'expiration_jours': 14, 'relance_jours': 3})
        self.assertFalse(fenetre['organisme_seul'])

    def test_ca4_contrat_seulement_les_particuliers(self):
        self.signer(TypeModele.CONTRAT, {**REGLAGE, 'signataires': ['apprenant', 'organisme']})
        fenetre = self.preparer('contrat')
        self.assertEqual([(p['nom'], p['detail']) for p in fenetre['personnes']], [('Paul Garnier', 'Particulier')])

    def test_contrat_sans_particulier_message(self):
        self.session.apprenants.remove(self.paul)
        self.signer(TypeModele.CONTRAT, {**REGLAGE, 'signataires': ['apprenant', 'organisme']})
        fenetre = self.preparer('CONTRAT')
        self.assertEqual(fenetre['blocage']['code'], 'PERSONNE')
        self.assertIn('Aucun particulier', fenetre['blocage']['message'])

    def test_contrat_de_sous_traitance_le_formateur_externe(self):
        externe = Formateur.objects.create(prenom='Nadia', nom='Benali', email='nadia@exemple.fr', organisme=self.org,
                                           statut=Formateur.Statut.SOUS_TRAITANT)
        salarie = Formateur.objects.create(prenom='Claire', nom='Martin', email='claire@exemple.fr', organisme=self.org,
                                           statut=Formateur.Statut.SALARIE)
        self.session.formateurs.add(externe, salarie)
        self.signer(TypeModele.CONTRAT_SOUS_TRAITANCE, {**REGLAGE, 'signataires': ['formateur', 'organisme']})
        fenetre = self.preparer('CONTRAT_SOUS_TRAITANCE')
        self.assertEqual([(p['nom'], p['detail']) for p in fenetre['personnes']], [('Nadia Benali', 'Formateur externe')])
        # Le formateur n'a pas de téléphone : demandé seulement pour un code par SMS (l'écran filtre)
        self.assertEqual([m['champ'] for m in fenetre['personnes'][0]['manques']], ['telephone'])

    def test_document_sans_zone_de_signature(self):
        fenetre = self.preparer()  # modèle d'origine : pas de signature
        self.assertEqual((fenetre['version'], fenetre['blocage']['code']), ("Modèle d'origine", 'SANS_ZONE'))

    def test_ca9_certificat_session_pas_terminee(self):
        self.signer(TypeModele.CERTIFICAT, {**REGLAGE, 'signataires': ['organisme']})
        fenetre = self.preparer('CERTIFICAT')
        self.assertEqual(fenetre['blocage']['code'], 'SESSION_PAS_TERMINEE')
        self.assertIn('s’envoie seulement après la fin de la session', fenetre['blocage']['message'])
        self.assertTrue(fenetre['organisme_seul'])

    def test_certificat_des_le_dernier_jour(self):
        self.signer(TypeModele.CERTIFICAT, {**REGLAGE, 'signataires': ['organisme']})
        terminee = self.session_terminee(self.formation, [self.paul])
        fenetre = self.preparer('CERTIFICAT', session=terminee.pk)
        self.assertEqual((fenetre['session'], fenetre['blocage']), (terminee.pk, None))
        self.assertEqual([p['nom'] for p in fenetre['personnes']], ['Paul Garnier'])

    def test_ca3_depuis_une_formation_seulement_ses_sessions(self):
        autre = Formation.objects.create(reference='F-2', intitule='Excel', proprietaire=self.compte)
        self.nouvelle_session(autre, [self.paul])
        tous = self.preparer()
        self.assertEqual(len(tous['sessions']), 2)
        siens = self.preparer(formation=self.formation.pk)
        self.assertEqual([s['id'] for s in siens['sessions']], [self.session.pk])

    def test_formation_sans_session(self):
        autre = Formation.objects.create(reference='F-2', intitule='Excel', proprietaire=self.compte)
        fenetre = self.preparer(formation=autre.pk)
        self.assertEqual((fenetre['sessions'], fenetre['blocage']['code']), ([], 'SANS_SESSION'))

    def test_version_de_la_formation(self):
        ModeleFormation.objects.create(formation=self.formation, type=TypeModele.CONVENTION,
                                       contenu=f'<p>Copie</p>{zones("entreprise", "organisme")}', signature=REGLAGE)
        self.assertEqual(self.preparer(formation=self.formation.pk)['version'], 'Modèle de la formation')

    def test_document_cree_pour_la_formation_selon_ses_signataires(self):
        cree = ModeleFormation.objects.create(formation=self.formation, origine=ModeleFormation.Origine.CREE,
                                              nom='Charte qualité', contenu=f'<p>Charte</p>{zones("apprenant")}',
                                              signature={**REGLAGE, 'signataires': ['apprenant']})
        fenetre = self.preparer(f'formation-{cree.pk}')
        self.assertEqual((fenetre['document']['nom'], fenetre['version']),
                         ('Charte qualité', 'Document créé pour la formation'))
        self.assertEqual([p['nom'] for p in fenetre['personnes']], ['Paul Garnier', 'Lucas Petit'])  # par nom

    def test_ca7_information_manquante_entreprise_sans_signataire(self):
        self.cobalt.interlocuteur_email = ''
        self.cobalt.save()
        self.signer(TypeModele.CONVENTION, REGLAGE)
        (personne,) = self.preparer()['personnes']
        self.assertEqual(personne['manques'][0], {'cle': f'entreprise-{self.cobalt.pk}', 'champ': 'email',
                                                  'libelle': 'e-mail'})

    def test_refus(self):
        self.assertEqual(self.client.get('/signatures/preparer', {'reference': 'PROGRAMME'}).json()['code'],
                         'DOCUMENT_NON_SIGNABLE')
        self.assertEqual(self.client.get('/signatures/preparer', {'reference': 'INCONNU'}).status_code, 404)
        self.assertEqual(self.client.get('/signatures/preparer', {'reference': 'formation-999'}).status_code, 404)
        self.assertEqual(Client().get('/signatures/preparer', {'reference': 'CONVENTION'}).status_code, 401)
        cree = ModeleFormation.objects.create(formation=self.formation, origine=ModeleFormation.Origine.CREE,
                                              nom='Sans signature', contenu='<p>x</p>')
        self.assertEqual(self.client.get('/signatures/preparer', {'reference': f'formation-{cree.pk}'}).status_code, 400)

    def test_autre_organisme_ne_voit_pas_les_sessions(self):
        self.signer(TypeModele.CONVENTION, REGLAGE)
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        self.assertEqual(autre.get('/signatures/preparer', {'reference': 'CONVENTION'}).json()['sessions'], [])
        self.assertEqual(autre.get('/signatures/preparer', {'reference': 'CONVENTION',
                                                            'formation': self.formation.pk}).status_code, 404)


class EnvoyerTests(Base):
    def setUp(self):
        super().setUp()
        self.signer(TypeModele.CONVENTION, REGLAGE)

    def test_ca11_un_exemplaire_envoye_en_attente_avec_les_bons_signataires(self):
        reponse = self.envoyer()
        self.assertEqual(reponse.status_code, 201, reponse.content)
        self.assertEqual(reponse.json(), {'session_id': self.session.pk, 'reference': 'CONVENTION', 'envoyes': 1,
                                          'echecs': 0, 'noms_echecs': []})
        (demande,) = self.faux.demandes
        self.assertEqual([(s['prenom'], s['nom'], s['email']) for s in demande['signataires']],
                         [('Julie', 'Roux', 'julie@cobalt.fr'), ('Camille', 'Leroy', 'camille@organisme.fr')])
        (nom_fichier, pdf), = demande['documents']
        self.assertEqual(nom_fichier, 'Convention de formation - Cobalt Industrie.pdf')
        self.assertTrue(pdf.startswith(b'%PDF'))
        (ligne,) = DemandeSignature.objects.all()
        self.assertEqual((ligne.statut, ligne.personne, ligne.destinataire, ligne.version, ligne.entreprise),
                         ('EN_ATTENTE', f'entreprise-{self.cobalt.pk}', 'Cobalt Industrie', 'Personnalisé', self.cobalt))

    def test_ca8_reglages_et_ordre_pour_cet_envoi_seulement(self):
        reponse = self.envoyer(signataires=['organisme', 'entreprise'],
                               reglages={'verification': 'aucune', 'expiration_jours': 7, 'relance_jours': 0})
        self.assertEqual(reponse.status_code, 201)
        reglages = self.faux.demandes[0]['reglages']
        self.assertEqual((reglages['signataires'], reglages['expiration_jours'], reglages['verification']),
                         (['organisme', 'entreprise'], 7, 'aucune'))
        self.assertEqual(self.faux.demandes[0]['signataires'][0]['email'], 'camille@organisme.fr')
        self.assertEqual(ModeleGenerique.objects.get(type=TypeModele.CONVENTION).signature, REGLAGE)  # modèle inchangé

    def test_ca5_ca6_deja_envoye_grise_et_refuse_une_deuxieme_fois(self):
        self.assertEqual(self.envoyer().status_code, 201)
        self.assertTrue(self.preparer()['personnes'][0]['deja_envoye'])
        reponse = self.envoyer()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (409, 'DEJA_ENVOYE'))
        self.assertEqual(len(self.faux.demandes), 1)

    def test_ca6_deja_envoye_depuis_la_session(self):
        DemandeSignature.objects.create(session=self.session, reference='CONVENTION', nom_document='Convention',
                                        version='Personnalisé', personne=f'entreprise-{self.cobalt.pk}',
                                        destinataire='Cobalt Industrie', statut='OUVERTE', reglages={},
                                        yousign_id='x', fichier=b'')
        self.assertEqual(self.envoyer().status_code, 409)

    def test_une_demande_refusee_peut_etre_renvoyee(self):
        DemandeSignature.objects.create(session=self.session, reference='CONVENTION', nom_document='Convention',
                                        version='Personnalisé', personne=f'entreprise-{self.cobalt.pk}',
                                        destinataire='Cobalt Industrie', statut='REFUSEE', reglages={},
                                        yousign_id='x', fichier=b'')
        self.assertFalse(self.preparer()['personnes'][0]['deja_envoye'])
        self.assertEqual(self.envoyer().status_code, 201)

    def test_ca7_information_manquante_refusee(self):
        self.cobalt.interlocuteur_email = ''
        self.cobalt.save()
        reponse = self.envoyer()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'INFORMATION_MANQUANTE'))
        self.assertEqual(self.faux.demandes, [])

    def test_code_sms_sans_telephone_refuse(self):
        reponse = self.envoyer(reglages={'verification': 'sms', 'expiration_jours': 14, 'relance_jours': 3})
        self.assertEqual(reponse.json()['detail'], 'Information manquante pour Cobalt Industrie : téléphone.')
        self.cobalt.interlocuteur_telephone = '0612345678'
        self.cobalt.save()
        self.assertEqual(self.envoyer(reglages={'verification': 'sms', 'expiration_jours': 14,
                                                'relance_jours': 3}).status_code, 201)

    def test_refus_avant_tout_appel(self):
        cas = (
            ({'personnes': []}, 400, 'PERSONNE_OBLIGATOIRE'),
            ({'personnes': [f'apprenant-{self.paul.pk}']}, 400, 'PERSONNE_INTROUVABLE'),
            ({'signataires': ['organisme']}, 400, 'SIGNATURE_INVALIDE'),
            ({'reglages': {'verification': 'pigeon', 'expiration_jours': 14, 'relance_jours': 3}}, 400,
             'SIGNATURE_INVALIDE'),
            ({'session': 999999}, 404, 'SESSION_INTROUVABLE'),
        )
        for donnees, statut, code in cas:
            with self.subTest(code):
                reponse = self.envoyer(**donnees)
                self.assertEqual((reponse.status_code, reponse.json()['code']), (statut, code))
        self.assertEqual(self.faux.demandes, [])

    def test_ca9_certificat_session_pas_terminee_refuse(self):
        self.signer(TypeModele.CERTIFICAT, {**REGLAGE, 'signataires': ['organisme']})
        reponse = self.envoyer(reference='CERTIFICAT', personnes=[f'apprenant-{self.paul.pk}'])
        self.assertEqual(reponse.json()['code'], 'SESSION_PAS_TERMINEE')

    def test_ca10_certificat_l_organisme_signe_une_seule_fois(self):
        self.signer(TypeModele.CERTIFICAT, {**REGLAGE, 'signataires': ['organisme']})
        terminee = self.session_terminee(self.formation, [self.lucas, self.paul])
        reponse = self.envoyer(reference='CERTIFICAT', session=terminee.pk,
                               personnes=[f'apprenant-{self.lucas.pk}', f'apprenant-{self.paul.pk}'])
        self.assertEqual(reponse.json()['envoyes'], 2)
        (demande,) = self.faux.demandes  # une seule demande Yousign
        self.assertEqual(len(demande['documents']), 2)
        self.assertEqual([s['email'] for s in demande['signataires']], ['camille@organisme.fr'])
        lignes = DemandeSignature.objects.filter(session=terminee)
        self.assertEqual({(d.statut, d.yousign_id) for d in lignes}, {('A_SIGNER_PAR_VOUS', demande_id(1))})
        self.assertEqual(sorted(d.destinataire for d in lignes), ['Lucas Petit', 'Paul Garnier'])

    def test_yousign_indisponible_rien_enregistre(self):
        self.faux.erreur = YousignIndisponible('API_INJOIGNABLE')
        reponse = self.envoyer()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (502, 'YOUSIGN_INDISPONIBLE'))
        self.assertFalse(DemandeSignature.objects.exists())

    def test_yousign_refuse_l_adresse_message_clair(self):
        # Sandbox : seules les adresses de l'organisation Yousign sont acceptées (400 à l'activation)
        self.faux.erreur = YousignIndisponible('API_HTTP_400')
        reponse = self.envoyer()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (502, 'YOUSIGN_REFUS'))
        self.assertIn('Vérifiez les adresses e-mail des signataires', reponse.json()['detail'])

    def test_certificat_yousign_indisponible(self):
        self.signer(TypeModele.CERTIFICAT, {**REGLAGE, 'signataires': ['organisme']})
        terminee = self.session_terminee(self.formation, [self.paul])
        self.faux.erreur = YousignIndisponible('DELAI_DEPASSE')
        reponse = self.envoyer(reference='CERTIFICAT', session=terminee.pk, personnes=[f'apprenant-{self.paul.pk}'])
        self.assertEqual(reponse.json()['code'], 'YOUSIGN_INDISPONIBLE')

    def test_ca12_rien_de_personnel_dans_les_journaux(self):
        with self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.envoyer()
        journal = json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str,
                             ensure_ascii=False)
        for personnel in ('Julie', 'Roux', 'julie@cobalt.fr', 'camille@organisme.fr', 'Cobalt'):
            self.assertNotIn(personnel, journal)
        self.assertIn('Document envoyé pour signature', journal)

    def test_non_connecte_401(self):
        self.assertEqual(Client().post('/signatures/', '{}', content_type='application/json').status_code, 401)


def demande_id(n):
    return f'00000000-0000-4000-8000-{n:012d}'


class CompleterTests(Base):
    def completer(self, cle, client=None, **donnees):
        return (client or self.client).put(f'/signatures/personnes/{cle}/', json.dumps(donnees),
                                           content_type='application/json')

    def test_ca7_completer_puis_cocher(self):
        self.cobalt.interlocuteur_email = ''
        self.cobalt.save()
        self.signer(TypeModele.CONVENTION, REGLAGE)
        reponse = self.completer(f'entreprise-{self.cobalt.pk}', email=' Julie.Roux@Cobalt.fr ')
        self.assertEqual(reponse.status_code, 200)
        self.cobalt.refresh_from_db()
        self.assertEqual(self.cobalt.interlocuteur_email, 'julie.roux@cobalt.fr')  # dans sa fiche
        manques = self.preparer()['personnes'][0]['manques']
        self.assertEqual([m['champ'] for m in manques], ['telephone'])  # seulement pour un code par SMS

    def test_telephone_de_l_apprenant_et_du_formateur(self):
        self.assertEqual(self.completer(f'apprenant-{self.paul.pk}', telephone='06 12 34 56 78').status_code, 200)
        self.paul.refresh_from_db()
        self.assertEqual(self.paul.telephone, '0612345678')
        formateur = Formateur.objects.create(prenom='Nadia', nom='Benali', email='n@exemple.fr', organisme=self.org)
        self.assertEqual(self.completer(f'formateur-{formateur.pk}', telephone='0698765432').status_code, 200)
        formateur.refresh_from_db()
        self.assertEqual(formateur.telephone, '0698765432')

    def test_refus(self):
        cle = f'apprenant-{self.paul.pk}'
        cas = ((cle, {'email': 'pas-un-email'}, 400, 'EMAIL_INVALIDE'),
               (cle, {'telephone': '12345'}, 400, 'TELEPHONE_INVALIDE'),
               (cle, {'email': '  '}, 400, 'INFORMATION_OBLIGATOIRE'),
               (cle, {'poste': 'x'}, 400, 'INFORMATION_OBLIGATOIRE'),
               ('inconnu-1', {'email': 'a@b.fr'}, 404, 'PERSONNE_INTROUVABLE'),
               ('apprenant-999999', {'email': 'a@b.fr'}, 404, 'PERSONNE_INTROUVABLE'))
        for c, donnees, statut, code in cas:
            with self.subTest(code=code, cle=c):
                reponse = self.completer(c, **donnees)
                self.assertEqual((reponse.status_code, reponse.json()['code']), (statut, code))

    def test_personne_d_un_autre_organisme_404_et_401(self):
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        self.assertEqual(self.completer(f'apprenant-{self.paul.pk}', autre, email='a@b.fr').status_code, 404)
        self.assertEqual(self.completer(f'apprenant-{self.paul.pk}', Client(), email='a@b.fr').status_code, 401)


class ListeSessionTests(Base):
    def test_ca11_les_exemplaires_et_leur_statut_dans_la_session(self):
        self.signer(TypeModele.CONVENTION, REGLAGE)
        self.envoyer()
        (ligne,) = self.client.get(f'/sessions/{self.session.pk}/signatures/').json()
        self.assertEqual((ligne['document'], ligne['destinataire'], ligne['statut'], ligne['statut_libelle'],
                          ligne['version']),
                         ('Convention de formation', 'Cobalt Industrie', 'EN_ATTENTE', 'En attente', 'Personnalisé'))
        autre = Client()
        connecter(autre, 'autre@organisme-b.fr')
        self.assertEqual(autre.get(f'/sessions/{self.session.pk}/signatures/').status_code, 404)
        self.assertEqual(Client().get(f'/sessions/{self.session.pk}/signatures/').status_code, 401)


class AncresTests(SimpleTestCase):
    def test_ancre_sous_chaque_zone_selon_l_ordre_de_l_envoi(self):
        contenu = f'<p>Texte</p>{zones("entreprise", "organisme")}'
        resultat = ancrer(contenu, ['organisme', 'entreprise'])
        self.assertLess(resultat.index('{{s2|signature'), resultat.index('{{s1|signature'))  # entreprise = s2
        self.assertEqual(resultat.count('|signature|'), 2)

    def test_zones_absentes_ancres_a_la_fin(self):
        resultat = ancrer('<p>Texte</p><div class="sigz" data-signataires="apprenant" data-ordre="libre"></div>',
                          ['apprenant'])
        self.assertTrue(resultat.endswith('{{s1|signature|180|60}}</p>'))

    def test_session_terminee_le_dernier_jour(self):
        aujourd_hui = timezone.localdate()
        self.assertTrue(signatures.session_terminee(Session(date_fin=aujourd_hui)))
        self.assertFalse(signatures.session_terminee(Session(date_fin=aujourd_hui + timedelta(days=1))))
        self.assertTrue(signatures.session_terminee(Session(date_fin=date(2020, 1, 1))))
