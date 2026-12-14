# Charte graphique Quali-formation

## Police
- Plus Jakarta Sans (400, 500, 600, 700).
- Titre de page : 28 px, 700. Titre de carte : 18 px, 700. Texte : 14-16 px. Libellé de champ : 13 px, 600, #334155. Aide sous un champ : 12 px, #475569.

## Couleurs
- Principale (boutons, onglet actif, liens) : #0F766E ; survol : #115E59.
- Texte : #0F172A ; texte secondaire : #64748B ; texte atténué : #94A3B8.
- Fond de page : #EEF2F6 (maquette E3) ; cartes : #FFFFFF ; bordures : #E2E8F0 ; bordure des champs : #CBD5E1.
- Élément de menu actif : fond #CCFBF1, texte #0F766E.
- Ligne mise en évidence : fond #F0FDFA.
- Erreur : #B91C1C (bordure du champ 2 px + message sous le champ).

## Pastilles (badges, en pilule, 13 px, 600)
- Verte (information connue) : fond #F0FDFA, texte #115E59.
- Orange (à confirmer / à faire) : fond #FFF7ED, texte #9A3412.
- Rouge (problème) : fond #FEF2F2, texte #991B1B.
- Grise (neutre) : fond #F1F5F9, texte #334155.

## Bulles d'initiales (34 px, ronde, 12,5 px, 800), une couleur par personne
#CCFBF1/#115E59 · #E0F2FE/#0369A1 · #EDE9FE/#6D28D9 · #FFEDD5/#C2410C · #FCE7F3/#BE185D · #DCFCE7/#15803D

## Composants
- Bouton principal : hauteur 32 px, fond #0F766E, texte blanc 13 px 600 (grand bouton d'appel : 42 px). Bouton secondaire : fond blanc, bordure #CBD5E1.
- Champ (saisie, liste, recherche) : hauteur 32 px, texte 13 px, arrondi 10 px, bordure 1 px #CBD5E1.
- Carte : fond blanc, bordure 1 px #E2E8F0, arrondi 16 px.
- Encadré d'information : fond #F0FDFA, bordure #99F6E4, texte #115E59, arrondi 12 px.
- Encadré d'erreur : fond #FEF2F2, bordure #FCA5A5, texte #991B1B.
- Panneau latéral à droite pour les créations, fond assombri derrière.

## Échelle de texte (demande BA du 11/12/2026, agrandie d’un cran le 13/12/2026)
Tailles vues à l’écran : texte courant 14,5 px ; titres de page 20 px ; titres de carte 15,5 à 17 px ; boutons et champs 14 px (tout texte sous 18 px : +1 px par rapport au 11/12).
Les pages publiques (accueil, connexion, questionnaires des apprenants) gardent une base de 16 px.
Sur ordinateur, tout le logiciel est affiché à 85 % (`--echelle` dans `frontend/src/index.css`) ; à partir de 1 600 px de
large, l'échelle grandit avec l'écran (0,9 à 2) pour garder environ 1 700 px de largeur utile (demande BA du 13/12/2026).

Le texte n'est pas réduit par les 85 % : toute taille s'écrit `calc(N * var(--px-texte))` pour N px à l'écran.
## Coque de l'application (maquette E3 « Barre flottante »)
Jetons dans `frontend/src/index.css` : `--pri` #0F766E, `--pri-h` #115E59, `--pri-50` #F0FDFA, `--pri-100` #CCFBF1,
`--ink2` #334155, `--muted` #64748B, `--faint` #94A3B8, `--line2` #F1F5F9, `--bg` #EEF2F6, `--notif` #DC2626 (pastille de
la cloche), ombres `--sh-side`, `--sh-panel`, `--sh-card`, `--sh-card-hover`.
- Barre latérale flottante : 232 px (216 px sous 1 000 px), 12 px de marge, arrondi 16 px, entrées de 32 px en 13 px, ombre `--sh-side`, toute la hauteur de la fenêtre et fixe au
  défilement. Entrée active : fond #0F766E, texte et icône blancs. « Bientôt » : grisée, pastille à contour. Compte : initiales,
  puis nom et organisme sur deux lignes. Sous 760 px : menu ouvert par le bouton ☰.
- Maquette L3 (13/12/2026) : la barre latérale n'est plus flottante sur ordinateur. Elle est collée au bord gauche, sur toute la hauteur et fixe au défilement, sans arrondi. Une ombre portée à droite (`1px 0 0 #E2E8F0, 6px 0 24px rgba(15,23,42,.07)`) la sépare du contenu. Le bouton de réduction est à l'intérieur, en haut à droite, à 12 px du bord. En menu réduit (68 px), il reste sur le bord. Sur téléphone, le menu ouvert reste une carte arrondie.
- Présentation « à plat » (maquette M1, 13/12/2026, toutes les pages) : la zone de contenu est sur fond blanc (`--carte`). Elle commence directement après le menu et va jusqu'au bord droit, avec 24 px de marge sur les côtés. La barre du haut est à plat : pleine largeur, sans arrondi ni ombre, avec un filet `--line` en bas et des marges de 12 × 24 px.
- Fiche session (maquette M1) : l'en-tête de la session est une bande pleine largeur collée sous la barre du haut. Il n'a ni arrondi, ni ombre, ni bordure sur les côtés, et un filet #E2E8F0 en bas. L'onglet Apprenants est posé sur le fond blanc, sans carte : « • APPRENANTS », un titre de 22 px, puis un tableau Apprenant / ⋯ (sans colonne « Inscrit via » depuis le 13/12/2026). Les initiales sont dans un carré de 40 px, sur l'un des 6 dégradés de la charte choisi à partir de l'identifiant.
- Page Sessions (maquette P2) : le titre « Sessions » est dans la barre du haut, sans bandeau de titre dessous. Ni « • FORMATIONS », ni second titre, ni sous-titre (demande BA du 14/12/2026) : la barre d'outils vient directement sous la barre du haut.
- Page Sessions (maquette P2) : recherche de 44 px sur la place restante, puis « Filtrer » (blanc, bordé) et « + Nouvelle session » (dégradé #0F766E → #14B8A6, ombre verte). Les onglets sont des boutons blancs de 38 px avec leur nombre ; l'onglet actif est en dégradé vert canard. La légende des couleurs reste sous les onglets (choix de la BA).
- Page Sessions (maquette P2) : cartes carrées sur 4 colonnes (3 sous 1 280 px, 2 sous 1 000 px, 1 sous 600 px), arrondi 18 px. Chaque carte a un petit calendrier de 56 × 60 px, dont la bande du mois prend l'un des 6 dégradés selon la formation. La pastille de statut garde les couleurs de la légende (En cours vert, À venir orange, Passée bleu). L'intitulé fait 16 px sur 2 lignes au plus. La barre des inscrits est vert canard, ou orange avec « Complet » quand la session est pleine.
- Fiche session, onglet Entreprises (maquette Q2) : posé sur le fond blanc, sans en-têtes de colonnes, et sans petit titre, titre ni phrase d'aide (demande BA du 14/12/2026) : la liste commence directement sous les onglets. Chaque ligne est une grille de 2 colonnes (1,1fr / 1fr, écart 24 px, marges 20 × 8 px) avec un filet #F1F5F9. À gauche, les initiales de l'entreprise dans un carré de 52 px (dégradés de l'onglet Apprenants), la raison sociale en 16 px et l'interlocuteur en 13 px #64748B (« — » s'il n'y en a pas). À droite, la pastille bleue « N salariés inscrits » (#EFF6FF / #1D4ED8), puis une pastille de 34 px par salarié avec ses initiales de 26 px. Il n'y a pas de bouton de création.
- Fiche session, onglet Formateurs (maquette O6) : posé sur le fond blanc, un formateur sous l'autre, sans en-têtes de colonnes. Chaque ligne a un filet #F1F5F9 et des initiales dans un carré de 48 px, sur les mêmes dégradés que l'onglet Apprenants. Le nom fait 15,5 px et l'e-mail 13 px. La pastille violette « Intervient » affiche par exemple « 5 jours · du 07/12/2026 au 11/12/2026 ». Les liens d'émargement (« Renvoyer le lien », « Copier le lien ») restent à gauche du ⋯.
- Fiche session (maquette L3) : contenu jusqu'au bord droit (12 px), 18 px entre les blocs. L'en-tête est clair : « ‹ Sessions » et « • SESSION », titre de 24 px, pastilles d'information, puis « Modifier la session » en dégradé vert et ⋯. Les 10 onglets sont des boutons de 40 px ; l'onglet actif est en dégradé vert. L'Aperçu contient la carte « Où en est la session ? » (pastilles chiffrées, barre de remplissage, calendrier violet) et le bloc « Informations » repliable. Le petit titre fait 12 px, en gras et en capitales vertes, précédé d'un point de 6 px (classe `fs-petit-titre`).
- En-tête : carte blanche de 56 px (arrondi 14 px, ombre `--sh-panel`, titre 19 px) ; à gauche le titre de la page, à droite ses boutons, un
  séparateur, la cloche et le profil. Une page y place son titre et ses boutons avec `<EnTetePage>`
  (`frontend/src/components/EnTetePage.jsx`) ; sinon la carte n'affiche que la cloche et le profil.
- Contenu : 1 180 px au plus, centré ; 16 à 18 px entre les blocs. Boutons et champs de toute l'application : 32 px de haut, 13 px, arrondi 10 px (tailles des logiciels de gestion courants, demande BA du 11/12/2026).
- Page Sessions (demande BA du 11/12/2026) : l'en-tête ne porte que le titre (avec la cloche et l'avatar) ; une seule ligne
  sous l'en-tête : onglets à gauche, recherche, « Filtrer » puis « + Nouvelle session » tout à droite (elle passe sur deux lignes
  si la place manque, les boutons restent à droite). « Filtrer » ouvre 4 filtres en colonnes de même largeur sur toute la
  barre (2 colonnes sous 1 100 px, 1 sur téléphone).
- Cartes (liste des sessions) : carrées (demande BA du 11/12/2026), 220 px au moins, autant par ligne que la largeur le permet
  (une par ligne et à la hauteur du contenu sur téléphone) ; arrondi 14 px, ombre `--sh-card`, lieu et formateur l'un sous l'autre.
- Couleur d'une session selon son état (point, barre des inscrits / texte) : en cours #0F766E / #0F766E ; à venir
  #D97706 / #B45309 ; passée #2563EB / #1D4ED8 ; annulée #94A3B8 / #991B1B.

## Fiche à onglets (en-tête et onglets compacts)
Règle à appliquer à toute page avec un en-tête et des onglets, même si la maquette de l'US montre plus grand
(modèle : fiche session SCRUM-168, classes `fs-*` de `frontend/src/sessions/sessions.css`).
- En-tête juste sous la carte d'en-tête de la coque (maquette E3 : il ne remonte plus sur la ligne de la cloche et du profil).
- Lien de retour « ‹ … » : 14 px, 600, #0F766E.
- Titre : 24 px, 700, à 10 px sous le lien de retour (au lieu des 28 px du titre de page).
- Lignes d'informations : 14 px, #64748B, 4 px sous le titre, 2 px entre elles ; éléments séparés par « · » (#CBD5E1).
- Onglets : 16 px sous l'en-tête, 13 px, 500, #334155 ; onglet actif #0F766E souligné de 2 px ; trait gris #E2E8F0 sous la rangée.
- Nombre d'un onglet : pastille de 20 px de haut, 12 px, 600, fond #F1F5F9 (onglet actif : fond #CCFBF1, texte #0F766E).
- Tous les onglets visibles sans barre de défilement : sur un petit écran, ils passent à la ligne.
- Contenu de l'onglet : 20 px sous les onglets.
