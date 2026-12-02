"""SCRUM-248 : variables d'environnement du poste de développement, lues dans backend/.env (ignoré par Git).

Sur la plateforme, le fichier n'existe pas : les variables sont injectées par l'environnement. Une variable déjà
définie dans l'environnement l'emporte toujours sur le fichier. Les valeurs ne sont jamais affichées ni journalisées.
"""

import os


def charger(chemin):
    """Ajoute à os.environ les lignes « NOM=valeur » de `chemin` (commentaires « # » et lignes vides ignorés,
    guillemets autour de la valeur retirés). Fichier absent : rien à faire."""
    try:
        with open(chemin, encoding='utf-8') as fichier:
            lignes = fichier.read().splitlines()
    except FileNotFoundError:
        return
    for ligne in lignes:
        ligne = ligne.strip()
        if not ligne or ligne.startswith('#') or '=' not in ligne:
            continue
        nom, _, valeur = ligne.partition('=')
        os.environ.setdefault(nom.strip(), valeur.strip().strip('"\''))
