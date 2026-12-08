"""SCRUM-267 (E12), partie modèle (RG-E49, RG-E23, RG-M23, RG-M35) : modèle de la feuille d'émargement d'une session.

Par défaut, le modèle « Feuille d'émargement » des Documents types (la version de l'organisme, sinon le modèle
d'origine). Sur une feuille pas encore lancée, « Importer ▾ » choisit pour toute la session un modèle de feuille de la
formation, ou un .docx de l'ordinateur (gardé avec la session, pas dans la Bibliothèque), ou revient au modèle par
défaut. Une feuille lancée garde le modèle qu'elle avait au lancement (le PDF de clôture l'utilisera). Chaque
changement est tracé (qui, quand). La feuille ouverte affiche le haut de page du modèle choisi (tout ce qui est
au-dessus de {{emargement_tableau}}), puis les tableaux des apprenants et du formateur (décision BA du 05/12/2026).
Journaux : jamais le nom ni le contenu d'un fichier."""

import html
import re

import mammoth
import nh3
from django.db import transaction

from quali_formation.documents_session import Contexte, remplir
from quali_formation.emargement import (
    A_LANCER,
    A_VENIR,
    _personne,
    lieu_affiche,
    organisme_de,
    statut,
)
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    ModificationEmargement,
    TypeModele,
)
from quali_formation.services import (
    BALISES_WORD,
    FORMAT_WORD,
    STYLES_WORD,
    TAILLE_MAX_WORD,
    ErreurMetier,
    ImportWordRefuse,
    session_service,
)

CHAMP_ORGANISME = 'utilisateur.organisme_id'
DEFAUT, FORMATION, IMPORT = 'DEFAUT', 'FORMATION', 'IMPORT'
NOM_DEFAUT = 'Feuille d’émargement (Documents types)'
TABLEAU = '{{emargement_tableau}}'
# Le bloc du tableau : celui de l'éditeur (div.emtab), un paragraphe qui ne contient que la variable, ou la variable seule
BLOC_TABLEAU = re.compile(r'<div class="emtab">.*?</div>|<p>\s*\{\{\s*emargement_tableau\s*\}\}\s*</p>|'
                          r'\{\{\s*emargement_tableau\s*\}\}', re.DOTALL)
# Word : {variable} ou {{variable}} (une accolade, comme dans les maquettes) -> {{variable}}
VARIABLE_UNE_ACCOLADE = re.compile(r'(?<!\{)\{\s*([a-z_]+)\s*\}(?!\})')
# Import d'une feuille : les tableaux Word sont gardés (décision BA du 05/12/2026)
BALISES_FEUILLE = BALISES_WORD | {'table', 'thead', 'tbody', 'tr', 'th', 'td'}
ATTRIBUTS_FEUILLE = {'td': {'colspan', 'rowspan'}, 'th': {'colspan', 'rowspan'}}
# RG-E23 : mentions obligatoires de la feuille (avertissement si l'une manque, sans bloquer)
MENTIONS = (('org_nom', 'le nom de l’organisme'), ('org_nda', 'le numéro de déclaration d’activité (NDA)'),
            ('formation_intitule', 'l’intitulé de la formation'), ('demi_journee_date', 'la date'),
            ('demi_journee_horaires', 'les horaires'), ('demi_journee_lieu', 'le lieu'))
MESSAGE_LANCEE = 'Le modèle ne change plus une fois la feuille lancée : elle garde celui qu’elle avait au lancement.'


def _refus(code, message, statut_http=400):
    return ErreurMetier(code, message, statut_http)


# ---- Le modèle de la session ----

def modeles_formation(session):
    """Les modèles de feuille de la formation de la session (copies nommées, et l'éventuelle copie de l'ancien modèle),
    du plus récent au plus ancien."""
    return list(ModeleFormation.objects.filter(formation_id=session.formation_id, type=TypeModele.EMARGEMENT)
                .order_by('-date_maj', '-id'))


def _nom_copie(modele):
    return modele.nom or 'Feuille d’émargement de la formation'


def modele_par_defaut(session):
    """Le modèle des Documents types : la version de l'organisme (compte qui a créé la formation), sinon l'origine."""
    generique = ModeleGenerique.objects.filter(proprietaire_id=session.formation.proprietaire_id,
                                               type=TypeModele.EMARGEMENT).first()
    if generique is not None:
        return generique.contenu
    origine = ModeleOrigine.objects.filter(type=TypeModele.EMARGEMENT).first()
    return origine.contenu if origine else ''


def modele_de_la_session(session):
    """{source, nom, contenu} : le modèle importé, sinon celui de la formation choisi, sinon le modèle par défaut."""
    if session.emargement_import_contenu:
        return {'source': IMPORT, 'nom': session.emargement_import_nom, 'contenu': session.emargement_import_contenu}
    choisi = session.emargement_modele
    if choisi is not None and choisi.formation_id == session.formation_id and choisi.type == TypeModele.EMARGEMENT:
        return {'source': FORMATION, 'nom': _nom_copie(choisi), 'contenu': choisi.contenu}
    return {'source': DEFAUT, 'nom': NOM_DEFAUT, 'contenu': modele_par_defaut(session)}


def modele_de_la_feuille(feuille):
    """Une feuille lancée garde le modèle de son lancement ; sinon, celui de la session."""
    if feuille.ouverte_le and feuille.modele_contenu:
        return {'source': 'LANCEMENT', 'nom': feuille.modele_nom, 'contenu': feuille.modele_contenu}
    return modele_de_la_session(feuille.session)


# ---- Haut et bas de page de la feuille (RG-E47) ----

def _variables_demi_journee(feuille):
    from quali_formation.documents_session import date_fr, heure_fr
    return {'demi_journee_date': f'{date_fr(feuille.date)} · {feuille.get_periode_display()}',
            'demi_journee_horaires': f'{heure_fr(feuille.heure_debut)} – {heure_fr(feuille.heure_fin)}',
            'demi_journee_lieu': lieu_affiche(feuille),
            'demi_journee_formateur': _personne(feuille.formateur) or 'Aucun formateur'}


def presentation(feuille):
    """{avant, apres} : le modèle de la feuille rempli pour cette demi-journée, coupé à la place du tableau des
    signatures (que l'écran affiche lui-même)."""
    contenu = modele_de_la_feuille(feuille)['contenu'] or ''
    for code, valeur in _variables_demi_journee(feuille).items():
        contenu = re.sub(r'\{\{\s*' + code + r'\s*\}\}', html.escape(valeur), contenu)
    contexte = Contexte(session=feuille.session, organisme=organisme_de(feuille.session), apprenants=[])
    morceaux = BLOC_TABLEAU.split(contenu, maxsplit=1)
    avant = remplir(morceaux[0], contexte)
    apres = remplir(morceaux[1], contexte) if len(morceaux) > 1 else ''
    return {'avant': avant, 'apres': apres}


def decrire_modele(feuille):
    """Pour le bouton « Importer ▾ » : modèle actuel, modèles de la formation (avec leur date de modification)."""
    actuel = modele_de_la_feuille(feuille)
    return {'modele': {'source': actuel['source'], 'nom': actuel['nom']},
            'modeles_formation': [{'id': m.pk, 'nom': _nom_copie(m), 'date_maj': m.date_maj}
                                  for m in modeles_formation(feuille.session)],
            'presentation': presentation(feuille)}


# ---- Import d'un .docx ----

def feuille_depuis_word(fichier):
    """Le .docx converti (mammoth), tableaux gardés, nettoyé (nh3) ; {variable} -> {{variable}}."""
    try:
        resultat = mammoth.convert_to_html(fichier, style_map=STYLES_WORD)
    except Exception as exc:  # pas un vrai .docx
        raise ImportWordRefuse('FICHIER_ILLISIBLE',
                               'Ce fichier Word n’a pas pu être lu. Vérifiez qu’il s’ouvre dans Word.') from exc
    propre = nh3.clean(resultat.value, tags=BALISES_FEUILLE, attributes=ATTRIBUTS_FEUILLE, link_rel=None,
                       strip_comments=True)
    return VARIABLE_UNE_ACCOLADE.sub(lambda m: '{{' + m.group(1) + '}}', propre)


def controler_import(contenu):
    """RG-E49 : {emargement_tableau} obligatoire (refus) ; mentions obligatoires de RG-E23 (avertissements)."""
    if not re.search(r'\{\{\s*emargement_tableau\s*\}\}', contenu):
        raise _refus('SANS_TABLEAU', 'Ce fichier ne contient pas {emargement_tableau} : ajoutez-le à l’endroit où doit '
                                     'figurer le tableau des signatures.')
    return [f'Il manque {libelle} : vérifiez votre modèle avant de l’utiliser.'
            for code, libelle in MENTIONS if not re.search(r'\{\{\s*' + code + r'\s*\}\}', contenu)]


# ---- Service ----

class ModeleFeuilleService:
    @staticmethod
    def _contexte(utilisateur, session_id, feuille_id):
        """(session, feuille) ; 404 autre centre ; 400 si la feuille est déjà lancée (le bouton n'y apparaît pas)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        feuille = (session.feuilles_emargement.select_related('session__formation', 'formateur')
                   .filter(pk=feuille_id).first())
        if feuille is None:
            raise _refus('FEUILLE_INTROUVABLE', 'Feuille d’émargement introuvable', 404)
        if statut(feuille) not in (A_VENIR, A_LANCER):
            raise _refus('FEUILLE_LANCEE', MESSAGE_LANCEE)
        return session, feuille

    @staticmethod
    def _enregistrer(session, feuille, utilisateur, modele=None, nom_import='', contenu_import=''):
        session.emargement_modele = modele
        session.emargement_import_nom = nom_import[:255]
        session.emargement_import_contenu = contenu_import
        session.save(update_fields=['emargement_modele', 'emargement_import_nom', 'emargement_import_contenu'])
        nom = modele_de_la_session(session)['nom']
        ModificationEmargement.objects.create(feuille=feuille, action=ModificationEmargement.Action.MODELE,
                                              precision=nom, par=utilisateur)
        return nom

    def _resultat(self, feuille, message, **autres):
        from quali_formation.emargement import detail_gestionnaire
        feuille.session.refresh_from_db()
        return {**detail_gestionnaire(feuille), 'message': message, **autres}

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "resultat.source"],
                message="Modèle de la feuille d'émargement choisi")
    @transaction.atomic
    def choisir(self, utilisateur, session_id, feuille_id, donnees):
        """« Depuis la formation » {source: FORMATION, modele} ou « Revenir au modèle par défaut » {source: DEFAUT}."""
        session, feuille = self._contexte(utilisateur, session_id, feuille_id)
        donnees = donnees if isinstance(donnees, dict) else {}
        modele = None
        if donnees.get('source') == FORMATION:
            modele = next((m for m in modeles_formation(session) if str(m.pk) == str(donnees.get('modele'))), None)
            if modele is None:
                raise _refus('MODELE_INTROUVABLE', 'Ce modèle n’est pas un modèle de feuille de la formation.', 404)
        elif donnees.get('source') != DEFAUT:
            raise _refus('SOURCE_INVALIDE', 'Choisissez un modèle de la formation ou le modèle par défaut.')
        nom = self._enregistrer(session, feuille, utilisateur, modele=modele)
        return self._resultat(feuille, f'Modèle « {nom} » utilisé pour les feuilles pas encore lancées de la session.',
                              source=modele_de_la_session(session)['source'], avertissements=[])

    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "extension", "taille", "resultat.source"],
                message="Modèle de la feuille d'émargement importé")
    @transaction.atomic
    def importer(self, utilisateur, session_id, feuille_id, fichier, extension, taille, nom_fichier):
        """« Depuis mon ordinateur » : .docx seulement (10 Mo au plus), avec {emargement_tableau} ; avertissement si une
        mention obligatoire manque. Le fichier reste propre à la session (pas ajouté à la Bibliothèque)."""
        session, feuille = self._contexte(utilisateur, session_id, feuille_id)
        if fichier is None or extension != FORMAT_WORD:
            raise ImportWordRefuse('FORMAT_INVALIDE', 'Seuls les fichiers Word (.docx) sont acceptés.')
        if taille > TAILLE_MAX_WORD:
            raise ImportWordRefuse('FICHIER_TROP_VOLUMINEUX', 'Le fichier dépasse 10 Mo : choisissez un document plus léger.')
        contenu = feuille_depuis_word(fichier)
        avertissements = controler_import(contenu)
        nom = self._enregistrer(session, feuille, utilisateur, nom_import=nom_fichier or 'Modèle importé',
                                contenu_import=contenu)
        return self._resultat(feuille, f'Modèle « {nom} » utilisé pour les feuilles pas encore lancées de la session.',
                              source=IMPORT, avertissements=avertissements)


modele_feuille_service = ModeleFeuilleService()
