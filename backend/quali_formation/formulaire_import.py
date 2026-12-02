"""SCRUM-242 « Importer son propre questionnaire ou quiz (Word ou Excel) » : détection des parties et des questions
d'un fichier, comme le prototype « Bibliothèque » (parseBlocks, parseRows). Ne lit que le contenu reçu, n'enregistre
rien et ne garde aucun fichier (RG73).

Word (RG70) : le HTML produit par mammoth (même conversion que l'import des documents types, SCRUM-215) est découpé
en blocs (titre, paragraphe, élément de liste), puis lu dans l'ordre : premier titre = titre du formulaire, texte
avant la première partie = introduction, titres suivants = parties, ligne numérotée ou finissant par « ? » ou « : » =
question, lignes ☐ ○ • - a) = réponses, ☒ ☑ « (x) » « * » = bonne réponse (quiz).
Excel (RG71) : ligne « Titre », en-tête contenant « Question », une ligne par question (modèle Excel fourni).
Une question dont le type est deviné, ou dont la bonne réponse manque (quiz), est marquée `a_verifier` (RG72)."""
import re
import unicodedata
from html.parser import HTMLParser

# Types des questions (RG49, RG55), libellés de l'écran (questions.js)
TYPES_QUESTIONNAIRE = {
    'choix_unique': 'Choix unique', 'choix_multiple': 'Choix multiples', 'echelle_1_5': 'Échelle de 1 à 5',
    'note_0_10': 'Note de 0 à 10', 'oui_non': 'Oui / Non', 'oui_non_precision': 'Oui / Non + précision',
    'auto_evaluation_objectifs': 'Auto-évaluation par objectif', 'texte_court': 'Réponse courte',
    'texte_long': 'Réponse longue', 'nombre': 'Nombre'}
TYPES_QUIZ = {
    'choix_unique_note': 'Choix unique (noté)', 'choix_multiple_note': 'Choix multiples (noté)',
    'vrai_faux_note': 'Vrai / Faux (noté)', 'ordre_note': "Remettre dans l'ordre (noté)",
    'texte_long_corrige': 'Réponse libre corrigée par le formateur', 'niveau_4': "Niveau d'acquisition (grille)",
    'auto_evaluation_objectifs': 'Auto-évaluation par objectif', 'texte_long': 'Réponse longue (non notée)',
    'signature': 'Signature'}
AVEC_OPTIONS = {'choix_unique', 'choix_multiple', 'choix_unique_note', 'choix_multiple_note', 'vrai_faux_note',
                'ordre_note', 'niveau_4'}
TYPES_NOTES = {'choix_unique_note', 'choix_multiple_note', 'vrai_faux_note', 'ordre_note', 'texte_long_corrige'}
TYPES_BONNE_REPONSE = {'choix_unique_note', 'choix_multiple_note', 'vrai_faux_note'}
CHOIX_UNIQUE_NOTE, CHOIX_MULTIPLE_NOTE, VRAI_FAUX_NOTE = 'choix_unique_note', 'choix_multiple_note', 'vrai_faux_note'
TEXTE_LONG, TEXTE_CORRIGE = 'texte_long', 'texte_long_corrige'
VRAI_FAUX = ['Vrai', 'Faux']
# Autres libellés acceptés dans la colonne « Type » du modèle Excel (prototype TYALIAS), sans accents ni ponctuation
ALIAS_TYPES = {
    'choix unique': 'choix_unique', 'choix multiple': 'choix_multiple', 'choix multiples': 'choix_multiple',
    'echelle': 'echelle_1_5', 'echelle 1 a 5': 'echelle_1_5', 'echelle de 1 a 5': 'echelle_1_5',
    'note': 'note_0_10', 'note 0 a 10': 'note_0_10', 'note de 0 a 10': 'note_0_10', 'oui non': 'oui_non',
    'oui non precision': 'oui_non_precision', 'reponse courte': 'texte_court', 'texte court': 'texte_court',
    'reponse longue': TEXTE_LONG, 'texte long': TEXTE_LONG, 'nombre': 'nombre', 'vrai faux': VRAI_FAUX_NOTE,
    'ordre': 'ordre_note', 'remettre dans l ordre': 'ordre_note', 'reponse libre': TEXTE_CORRIGE,
    'reponse libre corrigee': TEXTE_CORRIGE, 'auto evaluation': 'auto_evaluation_objectifs',
    'auto evaluation par objectif': 'auto_evaluation_objectifs', 'niveau': 'niveau_4',
    'niveau d acquisition': 'niveau_4', 'signature': 'signature'}

CASES = '☐□▢◻■☒☑'
DEBUT_REPONSE = re.compile(
    rf'^\s*(?:[{CASES}○●◯•▪◦\-–—*]|o(?=\s)|\[\s?[xX✓]?\s?\]|\(\s?[xX]?\s?\)|[a-hA-H][).](?=\s))\s*')
BONNE_AU_DEBUT = re.compile(r'^\s*(?:[☒☑✓✔]|\[\s?[xX✓]\s?\]|\(\s?[xX]\s?\))')
BONNE_A_LA_FIN = re.compile(r'\(\s*(?:x|bonne réponse)\s*\)\s*$', re.IGNORECASE)
ETOILE_A_LA_FIN = re.compile(r'\s\*\s*$')
REPONSES_SUR_UNE_LIGNE = re.compile(rf'[{CASES}]\s*[^{CASES}]+')
NUMERO = re.compile(r'^\s*(?:Q(?:uestion)?\s*)?\d{1,3}\s*[.)]\s+\S', re.IGNORECASE)
NUMERO_A_RETIRER = re.compile(r'^\s*(?:Q(?:uestion)?\s*)?\d{1,3}\s*[.)\-–:]\s*', re.IGNORECASE)
PARTIE_A_RETIRER = re.compile(r'^(?:partie|section)\s*\d+\s*[:\-–.]?\s*', re.IGNORECASE)
# Ligne d'échelle « 1 2 3 4 5 » : seulement des nombres (1 ou 2 chiffres) et des séparateurs, au moins 3 nombres
AUTRE_QU_ECHELLE = re.compile(r'[^\d\s\-–—/|,;]')
POINTILLES = re.compile(r'^[._…\-\s]{5,}$')
PLUSIEURS = re.compile(r'plusieurs|cochez (?:les|toutes)|choix multiples?', re.IGNORECASE)
ESPACES = re.compile(r'\s+')
MAX_LIGNES_EXCEL = 2000


def normaliser(texte):
    """« Échelle de 1 à 5 » -> « echelle de 1 a 5 » : minuscules, sans accents ni ponctuation."""
    sans_accents = unicodedata.normalize('NFKD', str(texte or '')).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', ' ', sans_accents.lower()).strip()


# ---- Word : blocs du HTML de mammoth ----

BLOCS = {'p': 'p', 'h1': 'h', 'h2': 'h', 'h3': 'h', 'h4': 'h'}


class _Blocs(HTMLParser):
    """Le HTML en blocs {k: h | p | uli | oli, t: texte, gras: tout le texte est en gras}, dans l'ordre (htmlBlocks)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.blocs = []
        self.listes = []
        self.courant = None
        self.gras = 0

    # Mêmes noms de paramètres que HTMLParser (tag, attrs, data)
    def handle_starttag(self, tag, attrs):
        if tag in ('ul', 'ol'):
            self._fermer()
            self.listes.append('uli' if tag == 'ul' else 'oli')
        elif tag == 'li':
            self._ouvrir(self.listes[-1] if self.listes else 'uli')
        elif tag in BLOCS and not (tag == 'p' and self.courant is not None and self.courant['k'] in ('uli', 'oli')):
            self._ouvrir(BLOCS[tag])
        elif tag == 'br' and self.courant is not None:
            self.courant['t'] += ' '
        elif tag in ('strong', 'b'):
            self.gras += 1

    def handle_endtag(self, tag):
        if tag in ('ul', 'ol'):
            self._fermer()
            if self.listes:
                self.listes.pop()
        elif tag in ('strong', 'b'):
            self.gras = max(0, self.gras - 1)
        elif tag == 'li' or (tag in BLOCS and self.courant is not None and self.courant['k'] not in ('uli', 'oli')):
            self._fermer()

    def handle_data(self, data):
        if self.courant is None:
            self._ouvrir('p')
        self.courant['t'] += data
        if self.gras:
            self.courant['gras_t'] += data

    def _ouvrir(self, k):
        self._fermer()
        self.courant = {'k': k, 't': '', 'gras_t': ''}

    def _fermer(self):
        if self.courant is not None:
            texte = self.courant['t'].strip()
            self.blocs.append({'k': self.courant['k'], 't': texte,
                               'gras': bool(texte) and self.courant['gras_t'].strip() == texte})
        self.courant = None


def blocs_du_html(html):
    lecteur = _Blocs()
    lecteur.feed(html or '')
    lecteur.close()
    lecteur._fermer()
    return lecteur.blocs


def _est_echelle(texte):
    """Sans expression à répétitions imbriquées (pas de lenteur possible sur un texte piégé)."""
    nombres = re.findall(r'\d+', texte)
    return len(nombres) >= 3 and all(len(n) <= 2 for n in nombres) and not AUTRE_QU_ECHELLE.search(texte)


def _est_question(texte, k):
    return (k == 'oli' or texte.endswith('?') or bool(NUMERO.match(texte))
            or (texte.endswith(':') and len(texte) < 140))


class _Detection:
    """Lecture des blocs dans l'ordre (prototype parseBlocks) : {titre, introduction, sections}."""

    def __init__(self, quiz):
        self.quiz = quiz
        self.titre = ''
        self.introduction = []
        self.sections = []
        self.question = None

    # -- étapes de la lecture d'un bloc ; chacune renvoie True si elle a pris le bloc
    def lire(self, bloc):
        texte = ESPACES.sub(' ', str(bloc.get('t') or '')).strip()
        if not texte:
            return
        for etape in (self._titre, self._reponses_sur_une_ligne, self._reponse, self._echelle, self._pointilles,
                      self._nouvelle_question, self._partie_en_gras, self._introduction, self._suite_de_question):
            if etape(texte, bloc):
                return
        self._ajouter_question(texte)

    def _titre(self, texte, bloc):
        if bloc['k'] != 'h':
            return False
        self._finir_question()
        if not self.titre and not self.sections:
            self.titre = texte
        else:
            self._nouvelle_partie(PARTIE_A_RETIRER.sub('', texte) or texte)
        return True

    def _reponses_sur_une_ligne(self, texte, _bloc):
        reponses = REPONSES_SUR_UNE_LIGNE.findall(texte) if self.question else []
        if len(reponses) < 2:
            return False
        for reponse in reponses:
            self._ajouter_reponse(reponse)
        return True

    def _reponse(self, texte, bloc):
        if self.question is None:
            return False
        if DEBUT_REPONSE.match(texte) or (bloc['k'] == 'uli' and not texte.endswith('?')):
            self._ajouter_reponse(texte)
            return True
        return False

    def _echelle(self, texte, _bloc):
        if self.question is None or self.question['options'] or not _est_echelle(texte):
            return False
        self.question['echelle'] = [int(n) for n in re.findall(r'\d+', texte)]
        return True

    def _pointilles(self, texte, _bloc):
        if self.question is None or not POINTILLES.match(texte):
            return False
        self.question['ligne'] = True
        return True

    def _nouvelle_question(self, texte, bloc):
        if not (_est_question(texte, bloc['k']) or bloc['k'] == 'uli'):
            return False
        self._ajouter_question(NUMERO_A_RETIRER.sub('', texte).strip())
        return True

    def _partie_en_gras(self, texte, bloc):
        if not (bloc.get('gras') and len(texte) < 90 and not texte.endswith(('.', '?', ':'))):
            return False
        return self._titre(texte, {'k': 'h'})

    def _introduction(self, texte, _bloc):
        if self.sections or self.question is not None:
            return False
        if not self.titre and len(texte) < 90:
            self.titre = texte
        else:
            self.introduction.append(texte)
        return True

    def _suite_de_question(self, texte, _bloc):
        question = self.question
        if question is None or question['options'] or question.get('echelle'):
            return False
        question['texte'] += f' {texte}'
        return True

    # -- construction
    def _nouvelle_partie(self, titre):
        self.sections.append({'titre': titre, 'questions': []})

    def _ajouter_question(self, texte):
        self._finir_question()
        if not self.sections:
            self._nouvelle_partie('Partie 1')
        self.question = {'texte': texte, 'options': [], 'bonnes': []}
        self.sections[-1]['questions'].append(self.question)

    def _ajouter_reponse(self, texte):
        bonne = bool(BONNE_AU_DEBUT.match(texte) or BONNE_A_LA_FIN.search(texte) or ETOILE_A_LA_FIN.search(texte))
        reponse = ETOILE_A_LA_FIN.sub('', BONNE_A_LA_FIN.sub('', DEBUT_REPONSE.sub('', texte))).strip()
        if not reponse:
            return
        self.question['options'].append(reponse)
        if bonne:
            self.question['bonnes'].append(len(self.question['options']) - 1)

    def _finir_question(self):
        if self.question is not None:
            terminer_question(self.question, self.quiz)
        self.question = None

    def resultat(self):
        self._finir_question()
        return {'titre': self.titre[:200], 'introduction': '\n'.join(self.introduction),
                'sections': [s for s in self.sections if s['questions']]}


# ---- Type d'une question détectée (prototype fin) ----

def _type_echelle(question, quiz):
    question['options'] = []
    if quiz:
        question['a_verifier'] = True
        return 'auto_evaluation_objectifs'
    nombres = question['echelle']
    return 'note_0_10' if min(nombres) == 0 and max(nombres) >= 10 else 'echelle_1_5'


def _deux_reponses(question, premiere, seconde):
    options = question['options']
    return len(options) == 2 and normaliser(options[0]) == premiere and normaliser(options[1]) == seconde


def _type_choix(question, quiz):
    """Une question qui propose des réponses : Oui / Non, Vrai / Faux, choix unique ou multiples."""
    bonnes = question['bonnes']
    if _deux_reponses(question, 'oui', 'non') and not quiz:
        question['options'] = []
        return 'oui_non'
    if _deux_reponses(question, 'vrai', 'faux'):
        question['options'] = list(VRAI_FAUX)
        return VRAI_FAUX_NOTE if quiz else 'choix_unique'
    if len(question['options']) == 1:
        question['a_verifier'] = True
    if quiz:
        return CHOIX_MULTIPLE_NOTE if len(bonnes) > 1 else CHOIX_UNIQUE_NOTE
    return 'choix_multiple' if PLUSIEURS.search(question['texte']) or len(bonnes) > 1 else 'choix_unique'


def _deviner_type(question, quiz):
    if question.get('echelle'):
        return _type_echelle(question, quiz)
    if question['options']:
        return _type_choix(question, quiz)
    if not question.get('ligne'):
        question['a_verifier'] = True
    return TEXTE_CORRIGE if quiz else TEXTE_LONG


def terminer_question(question, quiz, type_question=None):
    """La question au format du contenu d'un formulaire ({texte, type, options, obligatoire} ; quiz : points, objectif,
    bonnes_reponses), type deviné s'il n'est pas donné ; `a_verifier` si une bonne réponse manque (quiz, RG72)."""
    type_question = type_question or _deviner_type(question, quiz)
    bonnes = question.pop('bonnes', [])
    question.pop('echelle', None)
    question.pop('ligne', None)
    question.setdefault('obligatoire', True)
    question['type'] = type_question
    if type_question not in AVEC_OPTIONS:
        question['options'] = []
    if type_question in TYPES_NOTES:
        question.setdefault('points', 1)
        question.setdefault('objectif', 1)
    else:
        question.pop('points', None)
        question.pop('objectif', None)
    if type_question in TYPES_BONNE_REPONSE:
        question['bonnes_reponses'] = sorted(set(bonnes))
        if not bonnes:
            question['a_verifier'] = True
    return question


def detecter_word(html, quiz):
    """RG70 : le formulaire détecté dans le HTML d'un fichier Word."""
    detection = _Detection(quiz)
    for bloc in blocs_du_html(html):
        detection.lire(bloc)
    return detection.resultat()


# ---- Excel : modèle fourni (RG71) ----

def _entete(valeur):
    # « Bonne(s) réponse(s) » se lit comme « Bonne réponse » (forme non reconnue par le prototype)
    return normaliser(re.sub(r'\(s\)', '', str(valeur or ''), flags=re.IGNORECASE))


COLONNES = {'partie': r'^partie', 'question': r'^question$', 'type': r'^type', 'reponses': r'^reponses? propos|^reponses?$',
            'bonnes': r'^bonnes? reponses?', 'points': r'^points?', 'objectif': r'^objectif', 'obligatoire': r'^obligatoire'}


def _colonnes(entete):
    noms = [_entete(c) for c in entete]
    return {cle: next((i for i, nom in enumerate(noms) if re.search(motif, nom)), None)
            for cle, motif in COLONNES.items()}


def _type_excel(libelle, quiz):
    """Le type écrit dans la colonne « Type » (libellé de l'écran, code ou autre libellé connu) ; None s'il est inconnu
    (il sera deviné, prototype tyFrom)."""
    types = TYPES_QUIZ if quiz else TYPES_QUESTIONNAIRE
    texte = str(libelle or '').strip()
    nom = normaliser(texte)
    trouve = next((code for code, lib in types.items() if normaliser(lib) == nom or code == texte), None)
    if trouve or not nom:
        return trouve
    alias = ALIAS_TYPES.get(re.sub(r' note$', '', nom))
    if alias and quiz:
        alias = {'choix_unique': CHOIX_UNIQUE_NOTE, 'choix_multiple': CHOIX_MULTIPLE_NOTE}.get(alias, alias)
    if alias and not quiz and alias == VRAI_FAUX_NOTE:
        alias = 'choix_unique'
    return alias if alias in types else None


def _nombre(valeur, defaut):
    try:
        nombre = float(str(valeur).replace(',', '.'))
    except (TypeError, ValueError):
        return defaut
    return int(nombre) if nombre == int(nombre) else nombre


def _bonnes_excel(valeur, options):
    """Bonnes réponses : textes des réponses ou numéros (1 = première), séparés par | , ; ou retour à la ligne."""
    bonnes = []
    reponses = [normaliser(o) for o in options]
    for morceau in filter(None, (m.strip() for m in re.split(r'[|,;\n]', str(valeur or '')))):
        indice = int(morceau) - 1 if morceau.isdigit() else (
            reponses.index(normaliser(morceau)) if normaliser(morceau) in reponses else -1)
        if 0 <= indice < len(options) and indice not in bonnes:
            bonnes.append(indice)
    return bonnes


def _question_excel(cellule, quiz):
    """Une ligne du tableau : la question, avec son type donné ou deviné (et alors à vérifier)."""
    options = [o.strip() for o in re.split(r'[|\n]', cellule('reponses')) if o.strip()]
    question = {'texte': cellule('question'), 'options': options, 'bonnes': _bonnes_excel(cellule('bonnes'), options),
                'obligatoire': normaliser(cellule('obligatoire')) != 'non',
                'points': _nombre(cellule('points'), 1) or 1,
                'objectif': min(5, max(1, int(_nombre(cellule('objectif'), 1) or 1)))}
    type_question = _type_excel(cellule('type'), quiz)
    if type_question is None:  # type inconnu ou vide : deviné comme pour Word, à vérifier
        question['a_verifier'] = True
        return terminer_question(question, quiz)
    if type_question == VRAI_FAUX_NOTE:
        question['options'] = list(VRAI_FAUX)
    if type_question not in TYPES_BONNE_REPONSE:
        question['bonnes'] = []
    return terminer_question(question, quiz, type_question)


def _position_entete(lignes):
    """Numéro de la ligne d'en-tête (celle qui contient « Question »), parmi les 10 premières ; None sinon."""
    return next((i for i, ligne in enumerate(lignes[:10]) if any(normaliser(c) == 'question' for c in ligne)), None)


def _titre_excel(lignes):
    """Le titre donné par une ligne « Titre | … » au-dessus du tableau."""
    titre = ''
    for ligne in lignes:
        valeurs = [c for c in ligne if c]
        if len(valeurs) == 2 and normaliser(valeurs[0]).startswith('titre'):
            titre = valeurs[1][:200]
    return titre


def _lecteur_de_cellules(ligne, colonnes):
    """cellule('question') -> la valeur de cette colonne dans la ligne ('' si la colonne manque)."""
    def cellule(cle):
        i = colonnes[cle]
        return ligne[i] if i is not None and i < len(ligne) else ''
    return cellule


def _ajouter_question_excel(sections, cellule, quiz):
    """La question de la ligne, dans sa partie (une nouvelle partie quand le nom change ; « Partie 1 » par défaut)."""
    partie = cellule('partie') or (sections[-1]['titre'] if sections else 'Partie 1')
    if not sections or sections[-1]['titre'] != partie:
        sections.append({'titre': partie, 'questions': []})
    sections[-1]['questions'].append(_question_excel(cellule, quiz))


def detecter_excel(lignes, quiz):
    """RG71 : le formulaire détecté dans les lignes de la première feuille (valeurs des cellules)."""
    lignes = [['' if c is None else str(c).strip() for c in ligne] for ligne in lignes[:MAX_LIGNES_EXCEL]]
    resultat = {'titre': '', 'introduction': '', 'sections': []}
    position = _position_entete(lignes)
    if position is None:
        return resultat
    resultat['titre'] = _titre_excel(lignes[:position])
    colonnes = _colonnes(lignes[position])
    for ligne in lignes[position + 1:]:
        cellule = _lecteur_de_cellules(ligne, colonnes)
        if cellule('question'):
            _ajouter_question_excel(resultat['sections'], cellule, quiz)
    return resultat
