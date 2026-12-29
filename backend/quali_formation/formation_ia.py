"""SCRUM-308 « Remplir une nouvelle formation avec l'IA à partir d'un document ou de quelques phrases » (couche
service). POST /formations/ia/proposition/ : le texte d'un ancien programme (PDF, DOCX, PPTX) ou quelques phrases est
envoyé au service IA (SCRUM-307, anonymisé), avec le catalogue des blocs et les habitudes de l'organisme ; la réponse
est ensuite contrôlée ici (on ne fait pas confiance à l'IA) : seuls les blocs autorisés (RG3), jamais formateurs, tarif
ni résultats (RG4), options du catalogue seulement, référent handicap des Paramètres (RG5), questionnaire de
positionnement (RG6), attestation par défaut, réponses déjà saisies conservées (RG10). Rien n'est enregistré (RG9) :
le fichier est lu en mémoire, jamais écrit sur le disque ni en base.

Journal : organisme, utilisateur, type (fichier / texte), extension, taille en Ko, nombre de blocs proposés ; jamais
le texte, le nom du fichier ni la réponse."""

import html
import io
import json
import re
import zipfile
from pathlib import Path

from quali_formation.blocs import BLOCS, NATURE_PAR_DEFAUT, rempli
from quali_formation.ia.erreurs import IaIndisponible
from quali_formation.ia.service import REMPLACEMENT, service_ia
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import Formation
from quali_formation.parametres_emails import centre_du_gestionnaire
from quali_formation.relecture_ia import AUTRE_VERSION
from quali_formation.services import DonneesInvalides, _erreur_champ

FORMATS = ('.pdf', '.docx', '.pptx')
TAILLE_MAX = 10 * 1024 * 1024  # RG1 : 10 Mo
TEXTE_MIN = 30  # RG2
TEXTE_MAX = 30000  # caractères gardés du document
VALEUR_MAX = 2000
OBJECTIFS_MAX = 12
FONCTION = 'formation_proposition'
FICHIER, TEXTE = 'fichier', 'texte'
MESSAGE_FORMAT = 'Format non pris en charge'
MESSAGE_TROP_LOURD = 'Fichier trop lourd (10 Mo maximum)'

# Sources affichées à côté des champs (RG-IA4)
PDF, IA, PARAMETRES, FORMATIONS = 'PDF', 'IA', 'PARAMETRES', 'FORMATIONS'
MODALITES = ('PRESENTIEL', 'DISTANCIEL', 'MIXTE')

CHIPS, CHOIX, TEXTE_LIBRE = 'chips', 'choix', 'texte'
# Champs que l'IA peut remplir, par bloc (RG3), avec leurs options autorisées (frontend/src/formations/catalogue.js).
# Jamais : formateurs, assistance_dist, tarif, unite, taxe, financements, resultats_mesures, resultats_plan (RG4).
CHAMPS = {
    'public': {'public': (CHIPS, ('Salariés', 'Managers', "Demandeurs d'emploi", 'Indépendants', 'Débutants', 'Tout public')),
               'besoin': (TEXTE_LIBRE, None), 'prerequis': (TEXTE_LIBRE, None)},
    'methodes': {'methodes': (CHIPS, ('Exposés', 'Démonstrations', 'Ateliers', 'Mises en situation', 'Études de cas',
                                      'Classe inversée')),
                 'materiel': (CHIPS, ('Salle équipée', 'Vidéoprojecteur', 'Logiciels', 'Classe virtuelle',
                                      'Plateforme e-learning')),
                 'supports': (CHIPS, ('Support de cours', 'Fiches outils', 'Vidéos', 'Exercices corrigés', 'Bibliographie'))},
    'acces': {'acces': (CHIPS, ('Inscription par le centre', 'Formulaire', 'Entretien préalable', 'Sur dossier',
                                "Demande de l'employeur")),
              'delai': (TEXTE_LIBRE, None), 'lieu': (TEXTE_LIBRE, None), 'contact': (TEXTE_LIBRE, None)},
    'handicap': {'amenagements': (CHIPS, ('Supports adaptés', 'Rythme aménagé', 'Formation à distance possible',
                                          'Accompagnement individuel')),
                 'locaux': (TEXTE_LIBRE, None)},
    'positionnement': {'positionnement': (CHIPS, ('Questionnaire de positionnement', 'Entretien préalable', 'Test de niveau',
                                                  'Auto-évaluation', "Recueil des besoins avec l'entreprise"))},
    'evaluation': {'eval_pendant': (CHIPS, ('Quiz', 'Exercices', 'Observations', 'Cas pratiques')),
                   'evaluation': (CHIPS, ('QCM', 'Mise en situation', 'Étude de cas', 'Évaluation orale', 'Projet')),
                   'criteres': (TEXTE_LIBRE, None)},
    'suivi': {'part_distance': (TEXTE_LIBRE, None),
              'document': (CHOIX, ('Attestation de réalisation', 'Certificat de réalisation'))},
    'satisfaction': {'satisfaction': (CHIPS, ('À chaud (fin de formation)', 'À froid (3 mois après)',
                                              "Auprès de l'entreprise", 'Auprès du formateur'))},
}
# Clés de chaque bloc remplissable (pour RG10 : un bloc déjà rempli par le gestionnaire n'est pas touché)
CLES_BLOCS = {**{bloc: tuple(champs) for bloc, champs in CHAMPS.items()},
              'objectifs': ('objectifs',), 'handicap': ('ref_handicap', 'amenagements', 'locaux'),
              'suivi': ('reconnaissance', 'reconnaissance_code', 'certificateur', 'reconnaissance_autre', 'nature_action',
                        'part_distance', 'document')}
ORDRE_BLOCS = ('public', 'objectifs', 'methodes', 'acces', 'handicap', 'positionnement', 'evaluation', 'suivi',
               'satisfaction')
QUESTIONNAIRE_POSITIONNEMENT = 'Questionnaire de positionnement'  # RG6
DOCUMENT_PAR_DEFAUT = 'Attestation de réalisation'
# RG5 : habitudes des formations existantes (sans le contact, qui nomme une personne)
HABITUDES = ('acces', 'delai', 'lieu', 'satisfaction')
NB_FORMATIONS_HABITUDES = 3

CONSIGNES = """Tu aides un organisme de formation français à remplir la fiche d'une nouvelle formation (Qualiopi).
Tu reçois le texte d'un ancien programme ou une courte description, puis les habitudes de l'organisme.
Règles :
- Français simple et professionnel.
- Intitulé et durée : uniquement s'ils figurent dans le texte, sinon "" et null. N'invente rien.
- Modalité : "PRESENTIEL", "DISTANCIEL" ou "MIXTE" seulement si le texte la mentionne, sinon null.
- Objectifs : 3 à 6, chacun commence par un verbe d'action évaluable (utiliser, créer, appliquer…), sans
  « connaître » ni « comprendre » ; ils complètent la phrase « Le stagiaire sera capable de… ».
- Pour les champs à choix, uniquement les valeurs proposées, recopiées exactement.
- Ne mets jamais de prix, de financement, de formateur ni de résultat chiffré.
- Accès et satisfaction : reprends les habitudes de l'organisme quand il y en a.
- "sources" : pour chaque clé remplie (et "intitule", "duree_heures", "objectifs"), "DOCUMENT" si c'est repris du
  texte, "FORMATIONS" si c'est repris des habitudes, "IA" si tu l'as rédigé.
Champs de "valeurs" (clé : type, options) :
"""


def _description_champs():
    lignes = []
    for champs in CHAMPS.values():
        for cle, (genre, options) in champs.items():
            if genre == TEXTE_LIBRE:
                lignes.append(f'- {cle} : texte court')
            else:
                nombre = 'liste' if genre == CHIPS else 'une seule valeur'
                lignes.append(f"- {cle} : {nombre} parmi {json.dumps(options, ensure_ascii=False)}")
    return '\n'.join(lignes)


SCHEMA = {
    'type': 'object',
    'required': ['intitule', 'objectifs', 'valeurs', 'sources'],
    'properties': {
        'intitule': {'type': 'string'},
        'duree_heures': {'description': "nombre d'heures, ou null"},
        'modalite': {'description': 'PRESENTIEL, DISTANCIEL, MIXTE ou null'},
        'objectifs': {'type': 'array', 'items': {'type': 'string'}},
        'valeurs': {'type': 'object'},
        'sources': {'type': 'object'},
    },
}


# ---- Lecture du document ----

def _illisible():
    return DonneesInvalides([_erreur_champ(FICHIER, 'FICHIER_ILLISIBLE', 'Le document n’a pas pu être lu')])


def _texte_pdf(contenu):
    from pypdf import PdfReader
    return '\n'.join(page.extract_text() or '' for page in PdfReader(io.BytesIO(contenu)).pages)


def _texte_docx(contenu):
    import docx
    document = docx.Document(io.BytesIO(contenu))
    lignes = [p.text for p in document.paragraphs]
    lignes += [cellule.text for table in document.tables for rangee in table.rows for cellule in rangee.cells]
    return '\n'.join(lignes)


_DIAPOSITIVE = re.compile(r'^ppt/slides/slide(\d+)\.xml$')
_TEXTE_DIAPOSITIVE = re.compile(r'<a:t>([^<]*)</a:t>')


def _texte_pptx(contenu):
    """Texte des diapositives, dans l'ordre, lu dans le XML (expression régulière : aucun analyseur XML sur un fichier
    reçu) ; chaque diapositive est lue dans la limite de TAILLE_MAX (archive piégée)."""
    with zipfile.ZipFile(io.BytesIO(contenu)) as archive:
        diapositives = sorted((int(m.group(1)), nom) for nom in archive.namelist() if (m := _DIAPOSITIVE.match(nom)))
        textes = []
        for _, nom in diapositives:
            with archive.open(nom) as xml:
                textes.append(' '.join(html.unescape(t) for t in _TEXTE_DIAPOSITIVE.findall(xml.read(TAILLE_MAX).decode('utf-8', 'replace'))))
    return '\n'.join(textes)


LECTEURS = {'.pdf': _texte_pdf, '.docx': _texte_docx, '.pptx': _texte_pptx}


def lire_document(extension, contenu):
    """Texte du document (30 000 caractères au plus) ; 400 s'il est illisible ou vide (PDF scanné)."""
    try:
        texte = LECTEURS[extension](contenu)
    except Exception:  # noqa: BLE001 : fichier abîmé ou piégé, quelle que soit l'erreur de la bibliothèque
        raise _illisible() from None
    texte = re.sub(r'[ \t]+', ' ', texte).strip()
    if not texte:
        raise DonneesInvalides([_erreur_champ(FICHIER, 'FICHIER_VIDE', 'Le document ne contient pas de texte lisible')])
    return texte[:TEXTE_MAX]


def trop_lourd():
    return DonneesInvalides([_erreur_champ(FICHIER, 'FICHIER_TROP_LOURD', MESSAGE_TROP_LOURD)])


def lire_demande(fichier, texte):
    """Contrôles RG1, RG2 -> (type, extension, taille en Ko, texte, nom du fichier) ; 400 sinon (liste « erreurs »)."""
    texte = str(texte or '').strip()
    if fichier is None:
        if not texte:
            raise DonneesInvalides([_erreur_champ(TEXTE, 'SOURCE_REQUISE', 'Ajoutez un document ou décrivez votre formation')])
        if len(texte) < TEXTE_MIN:
            raise DonneesInvalides([_erreur_champ(TEXTE, 'TEXTE_TROP_COURT', 'Décrivez un peu plus votre formation')])
        return TEXTE, '', 0, texte[:TEXTE_MAX], None
    nom = Path(fichier.name or '').name
    extension = Path(nom).suffix.lower()
    if extension not in FORMATS:
        raise DonneesInvalides([_erreur_champ(FICHIER, 'FORMAT_INVALIDE', MESSAGE_FORMAT)])
    if fichier.size > TAILLE_MAX:
        raise trop_lourd()
    return FICHIER, extension.lstrip('.'), round(fichier.size / 1024), lire_document(extension, fichier.read()), nom[:255]


# ---- Réponses déjà saisies (RG10) ----

def _json(valeur, attendu):
    if isinstance(valeur, attendu):
        return valeur
    try:
        lu = json.loads(valeur or '')
    except (TypeError, ValueError):
        return attendu()
    return lu if isinstance(lu, attendu) else attendu()


def lire_saisie(donnees):
    """Réponses déjà saisies par le gestionnaire (champs du formulaire multipart ; valeurs et objectifs en JSON)."""
    return {'intitule': str(donnees.get('intitule') or '').strip(), 'duree_heures': str(donnees.get('duree_heures') or '').strip(),
            'modalite': str(donnees.get('modalite') or '').strip(), 'valeurs': _json(donnees.get('valeurs'), dict),
            'objectifs': [o for o in _json(donnees.get('objectifs'), list) if str(o).strip()]}


def _bloc_saisi(bloc, saisie):
    """Le gestionnaire a déjà répondu à une question du bloc (« Action de formation », cochée d'office, ne compte pas)."""
    if bloc == 'objectifs':
        return bool(saisie['objectifs']) or rempli(saisie['valeurs'].get('objectifs'))
    valeurs = saisie['valeurs']
    return any(rempli(valeurs.get(cle)) for cle in CLES_BLOCS[bloc]
               if not (cle == 'nature_action' and valeurs.get(cle) == NATURE_PAR_DEFAUT))


# ---- Contexte et contrôle de la réponse ----

def habitudes(utilisateur):
    """RG5 : réponses Accès et inscription et Satisfaction des 3 dernières formations validées du même propriétaire."""
    formations = Formation.objects.filter(proprietaire=utilisateur, statut=Formation.Statut.VALIDEE).order_by(
        '-date_mise_a_jour', '-id')[:NB_FORMATIONS_HABITUDES]
    return [{cle: f.valeurs[cle] for cle in HABITUDES if rempli((f.valeurs or {}).get(cle))} for f in formations]


def _contenu(texte, type_demande, connues):
    entete = 'Texte du programme' if type_demande == FICHIER else 'Description de la formation'
    return (f"{entete} :\n{texte}\n\nHabitudes de l'organisme (dernières formations validées) :\n"
            f"{json.dumps([h for h in connues if h], ensure_ascii=False) if any(connues) else 'aucune'}")


def _texte_propre(valeur):
    texte = str(valeur).strip() if isinstance(valeur, str | int | float) and not isinstance(valeur, bool) else ''
    # « [personne] » (nom retiré avant l'envoi) n'a pas de sens pour le gestionnaire : champ laissé vide
    return texte[:VALEUR_MAX] if texte and REMPLACEMENT not in texte else ''


def _valeur_autorisee(genre, options, valeur):
    if genre == CHIPS:
        choisies = valeur if isinstance(valeur, list) else [valeur]
        return [o for o in options if o in choisies] or None
    if genre == CHOIX:
        return valeur if valeur in options else None
    return _texte_propre(valeur) or None


def _source(sources, cle, connues):
    """RG-IA4 : DOCUMENT -> PDF, FORMATIONS seulement s'il y a des habitudes pour cette clé, IA sinon."""
    donnee = sources.get(cle) if isinstance(sources, dict) else None
    if donnee == 'DOCUMENT':
        return PDF
    if donnee == 'FORMATIONS' and any(cle in h for h in connues):
        return FORMATIONS
    return IA


def _duree(valeur):
    try:
        duree = float(str(valeur).replace(',', '.'))
    except (TypeError, ValueError):
        return None
    return round(duree, 2) if 0 < duree <= 10000 else None


def _objectifs(reponse):
    objectifs = [_texte_propre(o)[:255] for o in reponse.get('objectifs') or [] if isinstance(o, str)]
    return [o for o in objectifs if o][:OBJECTIFS_MAX]


def _valeurs_bloc(bloc, reponse, organisme):
    """Réponses retenues pour un bloc : options du catalogue seulement, puis les règles du logiciel (RG5, RG6)."""
    proposees = reponse.get('valeurs') if isinstance(reponse.get('valeurs'), dict) else {}
    valeurs = {}
    for cle, (genre, options) in CHAMPS.get(bloc, {}).items():
        valeur = _valeur_autorisee(genre, options, proposees.get(cle))
        if valeur:
            valeurs[cle] = valeur
    if bloc == 'handicap' and organisme.referent_handicap.strip():
        valeurs['ref_handicap'] = organisme.referent_handicap.strip()
    if bloc == 'positionnement' and QUESTIONNAIRE_POSITIONNEMENT not in valeurs.get('positionnement', []):
        valeurs['positionnement'] = [QUESTIONNAIRE_POSITIONNEMENT, *valeurs.get('positionnement', [])]
    if bloc == 'suivi':
        valeurs = {'reconnaissance': 'ATTESTATION', 'nature_action': NATURE_PAR_DEFAUT,
                   'document': valeurs.get('document', DOCUMENT_PAR_DEFAUT),
                   **({'part_distance': valeurs['part_distance']} if 'part_distance' in valeurs else {})}
    return valeurs


FORCEES = {'ref_handicap': PARAMETRES, 'reconnaissance': IA, 'nature_action': IA}


def lire_bloc(donnees):
    """SCRUM-309 (RG2) : bloc d'une « autre version » (id de blocs.py que l'IA peut remplir), ou None."""
    bloc = str(donnees.get('bloc') or '').strip()
    if bloc and bloc not in ORDRE_BLOCS:
        raise DonneesInvalides([_erreur_champ('bloc', 'BLOC_INVALIDE', 'Ce bloc ne peut pas être proposé par l’IA')])
    return bloc or None


def _reference(utilisateur, donnees):
    """Référence de la formation déjà enregistrée (brouillon rouvert), pour le journal ; None sinon."""
    identifiant = str(donnees.get('formation') or '')
    if not identifiant.isdigit():
        return None
    return Formation.objects.filter(pk=int(identifiant), proprietaire=utilisateur).values_list('reference', flat=True).first()


def _consignes(bloc):
    if not bloc:
        return CONSIGNES + _description_champs()
    titre = next(b.titre for b in BLOCS if b.id == bloc)
    return (CONSIGNES + _description_champs() + f"\nNouvelle proposition demandée pour le bloc « {titre} » seulement : "
            "propose une autre version, différente de la précédente, pour les champs de ce bloc.")


def appliquer_regles(reponse, saisie, organisme, connues, nom_source, bloc=None):
    """Réponse de l'IA -> proposition affichée : seuls les blocs autorisés et non remplis par le gestionnaire.
    SCRUM-309 (RG2) : avec `bloc`, seulement les champs de ce bloc (même s'il est déjà rempli : c'est une autre version)."""
    sources_ia = reponse.get('sources')
    proposition = {'intitule': None, 'duree_heures': None, 'modalite': None, 'objectifs': [], 'valeurs': {},
                   'sources': {}, 'blocs_proposes': [], 'nom_source': nom_source, 'sequences': []}
    if bloc:
        _remplir_blocs(proposition, (bloc,), reponse, organisme, connues)
        return proposition
    intitule = _texte_propre(reponse.get('intitule'))[:255]
    if intitule and not saisie['intitule']:
        proposition['intitule'] = intitule
        proposition['sources']['intitule'] = _source(sources_ia, 'intitule', connues)
    duree = _duree(reponse.get('duree_heures'))
    if duree and not saisie['duree_heures']:
        proposition['duree_heures'] = duree
        proposition['sources']['duree_heures'] = _source(sources_ia, 'duree_heures', connues)
    if reponse.get('modalite') in MODALITES and not saisie['modalite']:  # RG8
        proposition['modalite'] = reponse['modalite']
    _remplir_blocs(proposition, [b for b in ORDRE_BLOCS if not _bloc_saisi(b, saisie)], reponse, organisme, connues)
    return proposition


def _remplir_blocs(proposition, blocs, reponse, organisme, connues):
    sources_ia = reponse.get('sources')
    for bloc in blocs:
        if bloc == 'objectifs':
            proposition['objectifs'] = _objectifs(reponse)
            trouve = bool(proposition['objectifs'])
            if trouve:
                proposition['sources']['objectifs'] = _source(sources_ia, 'objectifs', connues)
        else:
            valeurs = _valeurs_bloc(bloc, reponse, organisme)
            proposition['valeurs'].update(valeurs)
            proposition['sources'].update({cle: FORCEES.get(cle) or _source(sources_ia, cle, connues) for cle in valeurs})
            trouve = bool(valeurs)
        if trouve:
            proposition['blocs_proposes'].append(bloc)


def _proposer_programme(proposition, saisie, donnees, demandeur, document):
    """SCRUM-310 (RG1) : le programme est proposé avec les blocs quand c'est possible (objectifs et durée connus, aucune
    séquence déjà saisie, RG10) ; si l'IA échoue pour le programme, les blocs restent proposés."""
    from quali_formation.programme_ia import (
        generer,  # programme_ia s'appuie sur ce module
    )

    objectifs = proposition['objectifs'] or saisie['objectifs']
    duree = proposition['duree_heures'] or _duree(saisie['duree_heures'])
    if not (objectifs and duree) or str(donnees.get('nb_sequences') or '0') != '0':
        return
    modalite = proposition['modalite'] or saisie['modalite'] or Formation.Modalite.PRESENTIEL
    try:
        proposition['sequences'] = generer(*demandeur, objectifs, duree, modalite, document)
    except IaIndisponible:
        return
    proposition['blocs_proposes'].append('programme')


class FormationIaService:
    @log_metier("service", champs=["utilisateur.id", "utilisateur.organisme_id", "resultat.type", "resultat.extension",
                                   "resultat.taille_ko", "resultat.nb_blocs", "resultat.action", "resultat.bloc",
                                   "resultat.reference", "erreur.champs"],
                message="Formation proposée par l'IA ({resultat.action}) : {resultat.nb_blocs} blocs")
    def proposer(self, utilisateur, fichier, texte, donnees):
        """POST /formations/ia/proposition/ -> {proposition, type, extension, taille_ko, nb_blocs} ; 403 si le compte
        n'est pas gestionnaire, 400 (liste « erreurs »), 503 IA_INDISPONIBLE. Rien n'est enregistré (RG9)."""
        organisme = centre_du_gestionnaire(utilisateur)
        bloc = lire_bloc(donnees)
        type_demande, extension, taille_ko, contenu, nom = lire_demande(fichier, texte)
        connues = habitudes(utilisateur)
        reponse = service_ia.generer(organisme, utilisateur, FONCTION, _consignes(bloc),
                                     _contenu(contenu, type_demande, connues), SCHEMA)
        saisie = lire_saisie(donnees)
        proposition = appliquer_regles(reponse, saisie, organisme, connues, nom, bloc)
        if not bloc:
            _proposer_programme(proposition, saisie, donnees, (organisme, utilisateur), contenu)
        # Journal (SCRUM-309, RG-IA7) : « autre version » d'un bloc, avec la référence d'un brouillon déjà enregistré
        return {'proposition': proposition, 'type': type_demande, 'extension': extension, 'taille_ko': taille_ko,
                'nb_blocs': len(proposition['blocs_proposes']), 'action': AUTRE_VERSION if bloc else 'PROPOSITION',
                'bloc': bloc, 'reference': _reference(utilisateur, donnees) if bloc else None}


formation_ia_service = FormationIaService()
