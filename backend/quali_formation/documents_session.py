"""SCRUM-220 « Utiliser le bon modèle pour générer les documents d'une session » (RG20, RG21, RG22).

Choix du modèle (RG20) : modèle de la formation, sinon modèle générique du compte, sinon modèle d'origine.
Chaque {{code}} est remplacé par sa valeur à la source du dictionnaire de données ; une valeur absente reste vide,
sans erreur (RG21). Passages conditionnels (<em class="cond">Si … :</em>) : affichés sans l'étiquette si la
condition est vraie, retirés sinon. Le contenu rempli et le PDF sont figés à la génération (RG22).
Un PDF par apprenant (contrat, convocation, attestation, certificat), un par entreprise cliente (convention), un
par session (programme, CGV, feuille d'émargement : décisions BA du 30/11/2026, SCRUM-245), un par formateur
sous-traitant (contrat de sous-traitance, RG-S04)."""
import html
import io
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone
from xhtml2pdf import pisa

from quali_formation.blocs import CERTIFICATIONS, RECONNAISSANCES
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    DocumentGenere,
    Formateur,
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    Session,
    TypeModele,
)
from quali_formation.objectifs import lettre
from quali_formation.services import (
    ErreurMetier,
    ModeleIntrouvable,
    formations_visibles,
)

VARIABLE = re.compile(r'\{\{\s*([A-Za-z0-9_]+)\s*\}\}')
# Plus petit bloc (paragraphe ou puce) qui contient un passage conditionnel, et l'étiquette « Si … : »
BLOC_CONDITIONNEL = re.compile(
    r'<(p|li)(\s[^>]*)?>((?:(?!<(?:p|li)[\s>]).)*?)<em class="cond">(.*?)</em>(.*?)</\1>', re.DOTALL)
BALISES = re.compile(r'<[^>]+>')
RETOUR_LIGNE = re.compile(r'<br\s*/?>')
RETOUR_LIGNE_FINAL = re.compile(r'<br\s*/?>\s*$')  # le passage conditionnel commence une nouvelle ligne
PREFIXES = {TypeModele.PROGRAMME: 'PRG', TypeModele.CGV: 'CGV', TypeModele.REGLEMENT: 'RI', TypeModele.CONVENTION: 'CONV',
            TypeModele.CONTRAT: 'CTR', TypeModele.CONVOCATION: 'CVC', TypeModele.CONTRAT_SOUS_TRAITANCE: 'CST',
            TypeModele.EMARGEMENT: 'EMG',
            TypeModele.ATTESTATION: 'ATT', TypeModele.CERTIFICAT: 'CRT'}
# SCRUM-245 : un seul document pour toute la session ; programme et CGV ne dépendent pas des apprenants (décision BA
# du 30/11/2026 : générables même sans apprenant)
# SCRUM-297 : le règlement intérieur aussi (même contenu pour tous, décision BA du 22/12/2026)
PAR_SESSION = {TypeModele.PROGRAMME, TypeModele.CGV, TypeModele.REGLEMENT, TypeModele.EMARGEMENT}
SANS_APPRENANT = {TypeModele.PROGRAMME, TypeModele.CGV, TypeModele.REGLEMENT, TypeModele.CONTRAT_SOUS_TRAITANCE}
# Variables dont la valeur est déjà du HTML (non échappée) : le tableau d'émargement ; SCRUM-110 : le programme détaillé
# et la liste des objectifs
VARIABLES_HTML = {'emargement_tableau', 'formation_programme_detaille', 'formation_objectifs_liste'}
PARAGRAPHE_VARIABLE = re.compile(r'<p(?:\s[^>]*)?>\s*\{\{\s*([A-Za-z0-9_]+)\s*\}\}\s*</p>')
JOURS = ('lun.', 'mar.', 'mer.', 'jeu.', 'ven.')
CHAMP_ORGANISME = 'utilisateur.organisme_id'
MESSAGE_SANS_SOUS_TRAITANT = ('Cette session n’a pas de formateur externe : pas de contrat de sous-traitance à '
                              'générer. Le contrat concerne les formateurs dont le statut est « Sous-traitant ».')
# Accord du mot qui suit le nombre de participants (convention : « participants », contrat : « stagiaires ») :
# « 1 participant », « 2 participants ». Aussi dans les modèles déjà personnalisés, sans toucher à leur texte.
ACCORD_EFFECTIF = re.compile(r'(\{\{\s*session_nb_participants\s*\}\}(?:\s|&nbsp;)+)(participant|stagiaire)s\b')


# ---- Convention (entreprises) et contrat de formation (particuliers) : messages communs à l'écran ----

def liste_noms(noms):
    """« A », « A et B », « A, B et C »."""
    noms = list(noms)
    return noms[0] if len(noms) == 1 else f'{", ".join(noms[:-1])} et {noms[-1]}'


def message_convention_particuliers(noms):
    """Convention pour des apprenants sans entreprise : bloqué."""
    return (f'La convention ne concerne que les entreprises. Pour {liste_noms(noms)}, choisissez le contrat de '
            f'formation.')


def message_contrat_entreprises(raisons_sociales):
    """Contrat de formation pour des entreprises : bloqué."""
    qui = (f'l’entreprise {raisons_sociales[0]}' if len(raisons_sociales) == 1
           else f'les entreprises {liste_noms(raisons_sociales)}')
    return f'Le contrat de formation ne concerne que les particuliers. Pour {qui}, choisissez la convention.'


def message_documents_formateurs(noms, plusieurs_documents=False):
    """Convention ou contrat de formation pour des formateurs : bloqué."""
    document = 'ces documents' if plusieurs_documents else 'ce document'
    return (f'La convention et le contrat de formation ne concernent pas les formateurs. Retirez {liste_noms(noms)} '
            f'des destinataires ou retirez {document}.')


def message_contrat_salaries(salaries, verbe='Programmer'):
    """Contrat de formation pour des salariés : avertissement à confirmer (jamais bloquant côté serveur).
    `salaries` : [(nom de l'apprenant, raison sociale de son entreprise)]."""
    noms = [nom for nom, _ in salaries]
    entreprises = list(dict.fromkeys(entreprise for _, entreprise in salaries))
    etre = 'est salarié(e)' if len(noms) == 1 else 'sont salarié(e)s'
    return (f'{liste_noms(noms)} {etre} de {liste_noms(entreprises)} : la convention est généralement le bon document. '
            f'{verbe} quand même ?')


class SessionIntrouvable(ErreurMetier):
    """404 : session inexistante ou d'un autre organisme (sans dire laquelle des deux)."""

    def __init__(self):
        super().__init__('SESSION_INTROUVABLE', 'Session introuvable', 404)


class DocumentIntrouvable(ErreurMetier):
    def __init__(self):
        super().__init__('DOCUMENT_INTROUVABLE', 'Document introuvable', 404)


class GenerationImpossible(ErreurMetier):
    """400 : rien à générer (session sans apprenant, convention sans entreprise cliente)."""

    def __init__(self, code, message):
        super().__init__(code, message, 400)


class PdfImpossible(ErreurMetier):
    """500 : le PDF n'a pas pu être créé ; rien n'est enregistré."""

    def __init__(self):
        super().__init__('PDF_IMPOSSIBLE', 'Les documents n’ont pas pu être créés. Réessayez.', 500)


# ---- Formats français ----

def date_fr(valeur):
    return valeur.strftime('%d/%m/%Y') if valeur else ''


def nombre_fr(valeur):
    """14 -> « 14 » ; 7.50 -> « 7,5 »."""
    if valeur is None:
        return ''
    texte = f'{Decimal(valeur).normalize():f}'
    return texte.replace('.', ',')


def montant_fr(valeur):
    """2400 -> « 2 400,00 € »."""
    if valeur is None:
        return ''
    entier, decimales = f'{Decimal(valeur):,.2f}'.split('.')
    return f'{entier.replace(",", " ")},{decimales} €'


def heures_fr(valeur):
    return f'{nombre_fr(valeur)} heures' if valeur is not None else ''


def heure_fr(valeur):
    return f'{valeur.hour}h{valeur.minute:02d}' if valeur else ''


def _texte(valeur):
    """Réponse libre d'un bloc de la formation (texte, liste…) en texte simple."""
    if valeur is None:
        return ''
    if isinstance(valeur, (list, tuple)):
        return ', '.join(t for t in (_texte(v) for v in valeur) if t)
    if isinstance(valeur, dict):
        return ', '.join(t for t in (_texte(v) for v in valeur.values()) if t)
    return str(valeur).strip()


def _joindre(*morceaux, separateur=' ; '):
    return separateur.join(m for m in morceaux if m)


def _personne(prenom, nom):
    return _joindre(prenom, nom, separateur=' ')


def prix_fr(valeur):
    """Prix saisi dans la fiche formation (« 1200 », « 1 200 », « 850,50 ») -> « 1 200 € », « 850,50 € » ;
    une saisie qui n'est pas un nombre est reprise telle quelle."""
    texte = _texte(valeur)
    if not texte:
        return ''
    try:
        montant = Decimal(re.sub(r'[\s\u00a0\u202f€]', '', texte).replace(',', '.'))
    except InvalidOperation:
        return texte
    if montant == montant.to_integral_value():
        return f'{int(montant):,} €'.replace(',', ' ')
    return montant_fr(montant)


def tableau_emargement(session, apprenants):
    """SCRUM-245 : tableau d'émargement (décision BA du 30/11/2026) : une ligne par apprenant, 2 colonnes par jour
    (matin, après-midi), du premier au dernier jour de la session, sans le samedi ni le dimanche."""
    jours = []
    if session.date_debut:
        jour, fin = session.date_debut, session.date_fin or session.date_debut
        while jour <= fin:
            if jour.weekday() < 5:
                jours.append(jour)
            jour += timedelta(days=1)
    dates = ''.join(f'<th colspan="2">{JOURS[j.weekday()]} {date_fr(j)}</th>' for j in jours)
    demi_journees = '<th>Matin</th><th>Après-midi</th>' * len(jours)
    cases = '<td></td>' * (2 * len(jours))
    lignes = ''.join(f'<tr><td>{html.escape(_personne(a.prenom, a.nom))}</td>{cases}</tr>' for a in apprenants)
    return (f'<table class="emargement"><thead><tr><th rowspan="2">Apprenant</th>{dates}</tr>'
            f'<tr>{demi_journees}</tr></thead><tbody>{lignes}</tbody></table>')


VIDE = '–'  # RG-110-13 : champ facultatif vide, séquence sans objectif
# Colonnes du programme détaillé et leur largeur (le PDF les ferait toutes égales : « N° » serrerait « Séquence »)
ENTETE_PROGRAMME = ''.join(f'<th width="{largeur}%">{titre}</th>' for titre, largeur in (
    ('N°', 5), ('Séquence', 30), ('Durée', 11), ('Modalité', 14), ('Méthodes et activités', 18), ('Objectifs', 9),
    ('Évaluation', 13)))


def _saisi_html(texte):
    """Texte saisi dans une séquence, échappé (RG-110-13 : « – » s'il est vide), retours à la ligne gardés."""
    texte = (texte or '').strip()
    return html.escape(texte).replace('\n', '<br>') if texte else VIDE


def _ligne_programme(numero, sequence, rang):
    lettres = ', '.join(lettre(p) for p in sorted(rang[lien.objectif_id] for lien in sequence.liens_objectifs.all()))
    titre = f'<b>{html.escape(sequence.titre)}</b>'
    if (sequence.contenu or '').strip():
        titre += f'<br>{_saisi_html(sequence.contenu)}'
    return (f'<tr><td>{numero}</td><td>{titre}</td><td>{heures_fr(sequence.duree_heures) or VIDE}</td>'
            f'<td>{html.escape(sequence.get_modalite_display() or "") or VIDE}</td>'
            f'<td>{_saisi_html(sequence.methodes_activites)}</td><td>{lettres or VIDE}</td>'
            f'<td>{_saisi_html(sequence.evaluation)}</td></tr>')


def tableau_programme(formation):
    """SCRUM-110 (RG-110-11, RG-110-13) : {{formation_programme_detaille}}, une ligne par séquence dans l'ordre (N°,
    titre et contenu, durée, modalité, méthodes, lettres des objectifs, évaluation), puis le total ; '' sans séquence.
    Tout texte saisi est échappé ; l'en-tête se répète sur chaque page du PDF (repeat)."""
    sequences = list(formation.sequences.all())
    if not sequences:
        return ''
    rang = {o.pk: i for i, o in enumerate(formation.objectifs.all())}
    lignes = ''.join(_ligne_programme(n, s, rang) for n, s in enumerate(sequences, start=1))
    total = sum((s.duree_heures or 0 for s in sequences), Decimal(0))
    return (f'<table class="programme" repeat="1"><thead><tr>{ENTETE_PROGRAMME}</tr></thead>'
            f'<tbody>{lignes}<tr class="total"><td colspan="7">{len(sequences)} séquence(s) · {nombre_fr(total)} h au '
            'total</td></tr></tbody></table>')


def liste_objectifs(formation):
    """SCRUM-110 (RG-110-12) : {{formation_objectifs_liste}}, « A. Rédiger une user story », un objectif par ligne ;
    '' sans objectif."""
    objectifs = list(formation.objectifs.all())
    if not objectifs:
        return ''
    lignes = ''.join(f'<li><b>{lettre(i)}.</b> {html.escape(o.libelle)}</li>' for i, o in enumerate(objectifs))
    return f'<ul class="objectifs">{lignes}</ul>'


# ---- Valeurs des variables (dictionnaire de données, colonne « Source ») ----

@dataclass
class Contexte:
    session: Session
    organisme: object = None
    apprenant: object = None
    entreprise: object = None
    apprenants: list = field(default_factory=list)  # apprenants concernés (convention : ceux de l'entreprise)
    formateur: object = None  # contrat de sous-traitance : le formateur externe qui le reçoit (RG-S04)
    numero: str = ''
    date_generation: object = None


def initiales_organisme(nom):
    """« NASSIBA BRAHIMI (ANASHOP) » -> « NB » : premières lettres des 2 premiers mots (à la place du logo, pas encore
    enregistré)."""
    mots = re.findall(r'[^\W\d_]+', unicodedata.normalize('NFKD', nom or '').encode('ascii', 'ignore').decode())
    return ''.join(m[0] for m in mots[:2]).upper() or '?'


def _valeurs_organisme(o):
    if o is None:
        return {}
    return {
        'org_initiales': initiales_organisme(o.raison_sociale),
        'org_nom': o.raison_sociale, 'org_adresse': o.adresse, 'org_siret': o.siret,
        'org_nda': o.numero_declaration_activite, 'org_region': o.region_nda, 'org_representant': o.representant_legal,
        'org_representant_fonction': o.fonction_representant, 'org_ville': o.ville_signature,
        'org_telephone': o.telephone, 'org_email': o.email_contact, 'org_referent_handicap': o.referent_handicap,
        'org_contact_stagiaires': o.contact_stagiaires, 'org_contact_technique': o.contact_assistance_technique,
        'org_taux_penalites': o.penalites_retard, 'org_mediateur': o.mediateur_consommation,
        'org_tribunal': o.ville_tribunal, 'org_delai_annulation': o.delai_annulation, 'org_dedit': o.montant_dedit,
        'org_conditions_abandon': o.conditions_abandon, 'prix_taux_tva': o.regime_tva,
    }


def texte_reconnaissance(valeurs):
    """SCRUM-296 (RG10) : « Certification visée » : le libellé du type ; pour une certification, « {libellé} – {code},
    certificateur : {certificateur} » ; pour « Autre », le texte saisi ; vide si non renseigné."""
    type_reconnaissance = (valeurs or {}).get('reconnaissance')
    if type_reconnaissance == 'AUTRE':
        return _texte(valeurs.get('reconnaissance_autre'))
    libelle = RECONNAISSANCES.get(type_reconnaissance, '')
    if type_reconnaissance not in CERTIFICATIONS:
        return libelle
    certificateur = _texte(valeurs.get('certificateur'))
    return _joindre(_joindre(libelle, _texte(valeurs.get('reconnaissance_code')), separateur=' – '),
                    certificateur and f'certificateur : {certificateur}', separateur=', ')


def _valeurs_formation(f):
    v = f.valeurs or {}
    programme = '; '.join(_joindre(s.titre, heures_fr(s.duree_heures) and f'({heures_fr(s.duree_heures)})', separateur=' ')
                          for s in f.sequences.all())
    return {
        'formation_intitule': f.intitule, 'formation_duree': heures_fr(f.duree_heures),
        'formation_modalite': f.get_modalite_display(), 'formation_objectifs': _texte(v.get('objectifs')),
        'formation_prerequis': _texte(v.get('prerequis')), 'formation_programme': programme,
        'formation_assistance_distance': _texte(v.get('assistance_dist')),
        'formation_moyens': _joindre(_texte(v.get('methodes')), _texte(v.get('materiel')), _texte(v.get('supports'))),
        'formation_evaluation': _texte(v.get('evaluation')),
        # SCRUM-245 : blocs « Public et prérequis », « Accès et inscription », « Tarif et financement »,
        # « Indicateurs de résultats » de la fiche ; date de mise à jour = dernière modification de la fiche
        'formation_public': _texte(v.get('public')), 'formation_delai_acces': _texte(v.get('delai')),
        'formation_tarif': _joindre(prix_fr(v.get('tarif')), _texte(v.get('taxe')), _texte(v.get('unite')).lower(),
                                    separateur=' ') if _texte(v.get('tarif')) else '',
        'formation_financements': _texte(v.get('financements')),
        'formation_indicateurs': _joindre(_texte(v.get('resultats_mesures')), _texte(v.get('resultats_plan'))),
        'formation_date_maj': date_fr(timezone.localtime(f.date_mise_a_jour)) if f.date_mise_a_jour else '',
        # SCRUM-110 : programme détaillé et objectifs avec leur lettre (HTML, voir VARIABLES_HTML)
        'formation_programme_detaille': tableau_programme(f), 'formation_objectifs_liste': liste_objectifs(f),
        # SCRUM-296 (RG10) : bloc « Reconnaissance et document remis »
        'formation_certification': texte_reconnaissance(v), 'formation_nature': _texte(v.get('nature_action')),
        'formation_part_distance': _texte(v.get('part_distance')),
    }


def _valeurs_session(s, apprenants):
    distanciel = s.modalite == Session.Modalite.DISTANCIEL
    horaires = f'{heure_fr(s.heure_debut)}-{heure_fr(s.heure_fin)}' if s.heure_debut and s.heure_fin else ''
    return {
        'session_date_debut': date_fr(s.date_debut), 'session_date_fin': date_fr(s.date_fin),
        'session_horaires': horaires, 'session_lieu': 'À distance' if distanciel else s.lieu,
        'session_lien': s.lien_classe_virtuelle,
        'session_formateur': ', '.join(_personne(f.prenom, f.nom) for f in s.formateurs.all()),
        # « Titres et qualités du formateur » : ses spécialités (décision BA du 2026-11-27, pas de champ dédié)
        'formateur_qualites': _joindre(*(_texte(f.specialites) for f in s.formateurs.all())),
        'session_nb_participants': str(len(apprenants)),
        'liste_apprenants': ', '.join(_joindre(_personne(a.prenom, a.nom), a.poste and f'({a.poste})', separateur=' ')
                                      for a in apprenants),
        'emargement_tableau': tableau_emargement(s, apprenants),
    }


def _valeurs_client(e):
    if e is None:
        return {}
    return {
        'client_nom': e.raison_sociale, 'client_siret': e.siret,
        'client_adresse': _joindre(e.adresse, _joindre(e.code_postal, e.ville, separateur=' '), separateur=', '),
        'client_signataire': _personne(e.interlocuteur_prenom, e.interlocuteur_nom),
        'client_signataire_fonction': e.interlocuteur_role,
    }


def valeurs_document(contexte):
    """Valeur de chaque variable pour ce document ; une information absente vaut '' (RG21)."""
    valeurs = {}
    valeurs.update(_valeurs_organisme(contexte.organisme))
    valeurs.update(_valeurs_formation(contexte.session.formation))
    valeurs.update(_valeurs_session(contexte.session, contexte.apprenants))
    valeurs.update(_valeurs_client(contexte.entreprise))
    if contexte.formateur is not None:  # le contrat ne nomme que son sous-traitant
        valeurs.update({'session_formateur': _personne(contexte.formateur.prenom, contexte.formateur.nom),
                        'formateur_qualites': _texte(contexte.formateur.specialites)})
    if contexte.apprenant is not None:
        valeurs.update({'apprenant_prenom': contexte.apprenant.prenom, 'apprenant_nom': contexte.apprenant.nom})
        if contexte.session.pk:  # SCRUM-274 (RG-E32) : total arrondi au quart d'heure inférieur, « 13 h 45 »
            from quali_formation.emargement_heures import (
                heures_suivies_texte,  # import ici : il importe ce module
            )
            valeurs['heures_suivies'] = heures_suivies_texte(contexte.session, contexte.apprenant)
    valeurs.update({'numero_document': contexte.numero, 'date_document': date_fr(contexte.date_generation)})
    return {cle: '' if valeur is None else str(valeur) for cle, valeur in valeurs.items()}


# ---- Passages conditionnels et remplissage ----

def _simplifier(texte):
    return unicodedata.normalize('NFKD', texte).encode('ascii', 'ignore').decode().lower()


def condition_vraie(etiquette, bloc, contexte, valeurs):
    """« Si distanciel (ou mixte) » : session pas en présentiel ; « Si un dédit est prévu » : montant du dédit
    renseigné ; « Si salarié » : apprenant d'une entreprise cliente ; autre condition : vraie seulement si toutes les
    variables du passage ont une valeur."""
    mots = _simplifier(BALISES.sub('', etiquette))
    if 'distanc' in mots or 'mixte' in mots:
        return contexte.session.modalite != Session.Modalite.PRESENTIEL
    if 'dedit' in mots:
        return bool(valeurs.get('org_dedit'))
    if 'salari' in mots:
        return contexte.entreprise is not None
    return all(valeurs.get(code) for code in VARIABLE.findall(bloc))


def appliquer_conditions(contenu, contexte, valeurs):
    def remplacer(m):
        balise, attributs, avant, etiquette, apres = m.groups()
        if not condition_vraie(etiquette, m.group(0), contexte, valeurs):
            # Passage sur sa propre ligne (après un retour à la ligne <br>) : seule cette ligne disparaît, le reste du
            # paragraphe est gardé (attestation : le nom de l'apprenant sans entreprise reste affiché)
            if RETOUR_LIGNE_FINAL.search(avant):
                ligne_suivante = RETOUR_LIGNE.split(apres, maxsplit=1)
                suite = ligne_suivante[1] if len(ligne_suivante) > 1 else ''
                return f'<{balise}{attributs or ""}>{RETOUR_LIGNE_FINAL.sub("", avant)}{suite}</{balise}>'
            return ''
        suite = apres.lstrip()
        if not BALISES.sub('', avant).strip() or BALISES.sub('', avant).rstrip()[-1] in '.!?':  # début de phrase
            suite = re.sub(r'^((?:<[^>]+>)*)(\w)', lambda d: d.group(1) + d.group(2).upper(), suite, count=1)
        return f'<{balise}{attributs or ""}>{avant}{suite}</{balise}>'

    contenu = BLOC_CONDITIONNEL.sub(remplacer, contenu)
    # Puce ou liste devenues vides (éditeur : <li><p>…</p></li>)
    contenu = re.sub(r'<li>\s*</li>', '', contenu)
    return re.sub(r'<ul>\s*</ul>', '', contenu)


def remplir(contenu, contexte):
    """Le contenu du modèle rempli pour ce destinataire : conditions appliquées, variables remplacées par leur valeur
    (échappée), vide si absente (RG21). Pas encore de logo (Paramètres) : l'emplacement « LOGO » est retiré (celui qui
    contient les initiales de l'organisme, feuille d'émargement, est gardé)."""
    valeurs = valeurs_document(contexte)
    contenu = appliquer_conditions(contenu or '', contexte, valeurs)
    if valeurs.get('session_nb_participants') == '1':
        contenu = ACCORD_EFFECTIF.sub(r'\1\2', contenu)
    contenu = re.sub(r'<span class="logo-ph">\s*LOGO\s*</span>', '', contenu)
    # SCRUM-245 : un tableau seul dans son paragraphe le remplace (un tableau ne peut pas être dans un paragraphe)
    contenu = PARAGRAPHE_VARIABLE.sub(
        lambda m: valeurs.get(m.group(1), '') if m.group(1) in VARIABLES_HTML else m.group(0), contenu)
    return VARIABLE.sub(lambda m: valeurs.get(m.group(1), '') if m.group(1) in VARIABLES_HTML
                        else html.escape(valeurs.get(m.group(1), '')), contenu)


# ---- PDF ----

CSS_PDF = '''
@page { size: A4; margin: 1.8cm 2cm; }
body { font-family: Helvetica; font-size: 10pt; line-height: 1.4; color: #111827; }
h1 { font-size: 15pt; text-align: center; margin: 12pt 0 4pt 0; }
h3 { font-size: 11pt; margin: 10pt 0 3pt 0; }
p { margin: 3pt 0; }
ul, ol { margin: 3pt 0; }
table.entete { width: 100%; border-bottom: 2px solid #0F766E; margin-bottom: 6pt; }
td.entete-logo { width: 35%; vertical-align: top; color: #0F766E; font-weight: bold; }
td.entete-coord { width: 65%; vertical-align: top; text-align: right; font-size: 9pt; }
table.emargement { width: 100%; border-collapse: collapse; margin: 6pt 0; font-size: 8.5pt; }
table.emargement th, table.emargement td { border: 1px solid #6B7280; padding: 3pt; text-align: center; }
table.emargement td { height: 26pt; }
table.emargement tbody td:first-child { text-align: left; }
table.programme { width: 100%; border-collapse: collapse; margin: 6pt 0; font-size: 9pt; }
table.programme th, table.programme td { border: 1px solid #D1D5DB; padding: 3pt; text-align: left; vertical-align: top; }
table.programme th { background-color: #F3F4F6; }
table.programme tr { page-break-inside: avoid; }
table.programme tr.total td { font-weight: bold; }
ul.objectifs { margin: 3pt 0; }
ul.objectifs li { margin: 1pt 0; }
'''


def _entete_en_tableau(contenu):
    """En-tête des modèles (<div class="eh"> : logo puis coordonnées) en tableau : le PDF ne sait pas aligner
    deux blocs côte à côte autrement."""
    def remplacer(m):
        parties = re.findall(r'<span(?:\s[^>]*)?>(.*?)</span>', m.group(1), re.DOTALL)
        logo, coordonnees = ('', parties[-1]) if len(parties) < 2 else (parties[0], parties[-1])
        return (f'<table class="entete"><tr><td class="entete-logo">{logo}</td>'
                f'<td class="entete-coord">{coordonnees}</td></tr></table>')
    return re.sub(r'<div class="eh">(.*?)</div>', remplacer, contenu, flags=re.DOTALL)


def pdf_depuis_html(contenu, titre='', css=CSS_PDF, pied=''):
    """Le document rempli en PDF (octets). Lève PdfImpossible si la conversion échoue. `css` : SCRUM-262, styles des
    zones de signature en plus. `pied` : bas de chaque page (bloc id="pied", placé par un @frame de `css`)."""
    page = (f'<html><head><meta charset="utf-8"><title>{html.escape(titre)}</title><style>{css}</style></head>'
            f'<body>{pied}{_entete_en_tableau(contenu)}</body></html>')
    sortie = io.BytesIO()
    resultat = pisa.CreatePDF(page, dest=sortie, encoding='utf-8')
    if resultat.err:
        raise PdfImpossible()
    return sortie.getvalue()


# ---- Service ----

class DocumentSessionService:
    """Onglet Documents d'une session (SCRUM-220)."""

    @staticmethod
    def _session(utilisateur, session_id):
        session = (Session.objects.filter(pk=session_id, formation__in=formations_visibles(utilisateur))
                   .select_related('formation').prefetch_related('formateurs', 'formation__sequences').first())
        if session is None:
            raise SessionIntrouvable()
        return session

    @staticmethod
    def _type(type_modele):
        origine = ModeleOrigine.objects.filter(type=str(type_modele).upper()).first()
        if origine is None:
            raise ModeleIntrouvable()
        return origine

    @staticmethod
    def modele_a_utiliser(utilisateur, session, origine):
        """RG20 : (contenu, source) : modèle de la formation, sinon modèle générique du compte, sinon d'origine."""
        sien = ModeleFormation.objects.filter(formation=session.formation, type=origine.type).first()
        if sien is not None:
            return sien.contenu, DocumentGenere.Source.FORMATION
        generique = ModeleGenerique.objects.filter(proprietaire=utilisateur, type=origine.type).first()
        return (generique.contenu if generique else origine.contenu), DocumentGenere.Source.GENERIQUE

    @staticmethod
    def sous_traitants(session):
        """RG-S04 : formateurs externes de la session (statut « Sous-traitant »), destinataires du contrat de
        sous-traitance."""
        return [f for f in session.formateurs.all() if f.statut == Formateur.Statut.SOUS_TRAITANT]

    def lister(self, utilisateur, session_id):
        """L'en-tête de la session et, pour chaque document, le modèle utilisé (celui des documents générés, sinon
        celui qui serait utilisé maintenant) et les documents déjà générés."""
        session = self._session(utilisateur, session_id)
        generes = {}
        for d in session.documents.order_by('date_generation', 'id').only(
                'id', 'type', 'source', 'destinataire', 'numero', 'date_generation'):
            generes.setdefault(d.type, []).append(d)
        documents = []
        for origine in ModeleOrigine.objects.all().order_by('id'):
            siens = generes.get(origine.type, [])
            source = siens[0].source if siens else self.modele_a_utiliser(utilisateur, session, origine)[1]
            documents.append({'type': origine.type, 'nom': origine.nom, 'source': source, 'generes': [
                {'id': d.id, 'numero': d.numero, 'destinataire': d.destinataire, 'source': d.source,
                 'date_generation': d.date_generation} for d in siens]})
        ordre = list(TypeModele.values)
        documents.sort(key=lambda d: ordre.index(d['type']))
        return {'session': {'id': session.id, 'formation': session.formation.intitule,
                            'date_debut': session.date_debut, 'date_fin': session.date_fin,
                            'modalite': session.modalite, 'lieu': session.lieu,
                            'formateurs': [_personne(f.prenom, f.nom) for f in session.formateurs.all()]},
                'documents': documents}

    def generer(self, utilisateur, session_id, type_modele):
        """POST …/generer : vérifie qu'il y a des destinataires (400 sinon), puis génère (RG22 : contenu et PDF
        figés). Une nouvelle génération remplace les documents de ce type déjà générés pour la session."""
        session = self._session(utilisateur, session_id)
        origine = self._type(type_modele)
        apprenants = list(session.apprenants.select_related('entreprise_cliente').order_by('nom', 'prenom', 'id'))
        if not apprenants and origine.type not in SANS_APPRENANT:
            raise GenerationImpossible('SESSION_SANS_APPRENANT',
                                       'Cette session n’a pas d’apprenant : ajoutez des apprenants avant de générer les documents.')
        # SCRUM-274 (RG-E33) : certificat et attestation, seulement quand toutes les demi-journées sont terminées
        from quali_formation.emargement_heures import (
            document_de_fin_bloque,  # import ici : il importe ce module
        )
        bloque = document_de_fin_bloque(origine.type, session)
        if bloque:
            raise GenerationImpossible('DEMI_JOURNEES_NON_CLOTUREES', bloque)
        if origine.type == TypeModele.CONVENTION:
            entreprises = {a.entreprise_cliente_id: a.entreprise_cliente for a in apprenants if a.entreprise_cliente_id}
            if not entreprises:  # que des particuliers : ils sont tous nommés
                raise GenerationImpossible('SANS_ENTREPRISE_CLIENTE', message_convention_particuliers(
                    _personne(a.prenom, a.nom) for a in apprenants))
            destinataires = [(None, e, [a for a in apprenants if a.entreprise_cliente_id == e.id], None)
                             for e in sorted(entreprises.values(), key=lambda e: e.raison_sociale)]
        elif origine.type == TypeModele.CONTRAT_SOUS_TRAITANCE:
            destinataires = [(None, None, apprenants, f) for f in self.sous_traitants(session)]
            if not destinataires:
                raise GenerationImpossible('SANS_FORMATEUR_EXTERNE', MESSAGE_SANS_SOUS_TRAITANT)
        elif origine.type in PAR_SESSION:
            destinataires = [(None, None, apprenants, None)]
        else:
            destinataires = [(a, a.entreprise_cliente, apprenants, None) for a in apprenants]
        return self._generer(utilisateur, session, origine.type, origine, destinataires)

    @log_metier("service", champs=[CHAMP_ORGANISME, "session.id", "type_modele", "resultat.nombre"],
                message="Document de session généré", message_echec="Erreur de génération PDF")
    def _generer(self, utilisateur, session, type_modele, origine, destinataires):
        modele = self.modele_a_utiliser(utilisateur, session, origine)
        maintenant = timezone.now()
        with transaction.atomic():
            DocumentGenere.objects.filter(session=session, type=type_modele).delete()
            for destinataire in destinataires:
                self._creer_document(utilisateur, session, origine, modele, maintenant, destinataire)
        return {'type': type_modele, 'source': modele[1], 'nombre': len(destinataires)}

    @staticmethod
    def _creer_document(utilisateur, session, origine, modele, maintenant, destinataire):
        """Un document rempli et son PDF, figés (RG22). `modele` : (contenu, source) ; `destinataire` : (apprenant,
        entreprise, apprenants concernés, formateur)."""
        contenu, source = modele
        apprenant, entreprise, concernes, formateur = destinataire
        # Document de toute la session (SCRUM-245) : l'intitulé de la formation (décision BA du 30/11/2026)
        if apprenant is not None or formateur is not None:
            personne = apprenant or formateur
            nom = _personne(personne.prenom, personne.nom)
        else:
            nom = entreprise.raison_sociale if entreprise is not None else session.formation.intitule
        document = DocumentGenere.objects.create(
            session=session, type=origine.type, source=source, apprenant=apprenant, entreprise=entreprise,
            destinataire=nom, contenu='', date_generation=maintenant)
        document.numero = f'{PREFIXES[origine.type]}-{maintenant.year}-{document.pk:04d}'
        contexte = Contexte(session=session, organisme=utilisateur.organisme, apprenant=apprenant,
                            entreprise=entreprise, apprenants=concernes, formateur=formateur,
                            numero=document.numero,
                            date_generation=timezone.localdate(maintenant))
        document.contenu = remplir(contenu, contexte)
        document.fichier = pdf_depuis_html(document.contenu, f'{origine.nom} {document.numero}')
        document.save(update_fields=['numero', 'contenu', 'fichier'])
        return document

    def certificat(self, utilisateur, session, apprenant):
        """SCRUM-290 : PDF du certificat de réalisation d'un apprenant (pièce jointe d'une facture) : le plus récent,
        sinon généré pour lui seul (les documents déjà générés ne changent pas)."""
        document = (DocumentGenere.objects.filter(session=session, type=TypeModele.CERTIFICAT, apprenant=apprenant,
                                                  fichier__isnull=False).order_by('-date_generation', '-id').first())
        if document is None:
            origine = self._type(TypeModele.CERTIFICAT)
            apprenants = list(session.apprenants.select_related('entreprise_cliente').order_by('nom', 'prenom', 'id'))
            document = self._creer_document(utilisateur, session, origine,
                                            self.modele_a_utiliser(utilisateur, session, origine), timezone.now(),
                                            (apprenant, apprenant.entreprise_cliente, apprenants, None))
        return bytes(document.fichier)

    def pdf(self, utilisateur, session_id, document_id):
        """Le PDF figé d'un document (organisme connecté seulement, 404 sinon) : (octets, nom du fichier)."""
        session = self._session(utilisateur, session_id)
        document = DocumentGenere.objects.filter(session=session, pk=document_id).first()
        if document is None or not document.fichier:
            raise DocumentIntrouvable()
        nom = dict(TypeModele.choices)[document.type]
        return bytes(document.fichier), f'{nom} - {document.destinataire} - {document.numero}.pdf'


document_session_service = DocumentSessionService()
