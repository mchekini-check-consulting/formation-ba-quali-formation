# Charte graphique Quali-formation

## Police
- Plus Jakarta Sans (400, 500, 600, 700).
- Titre de page : 28 px, 700. Titre de carte : 18 px, 700. Texte : 14-16 px. Libellé de champ : 14 px, 600, #334155. Aide sous un champ : 13 px, #475569.

## Couleurs
- Principale (boutons, onglet actif, liens) : #0F766E ; survol : #115E59.
- Texte : #0F172A ; texte secondaire : #64748B ; texte atténué : #94A3B8.
- Fond de page : #EEF2F6 (maquette E3) ; cartes : #FFFFFF ; bordures : #E2E8F0 ; bordure des champs : #CBD5E1.
- Élément de menu actif : fond #CCFBF1, texte #0F766E.
- Ligne mise en évidence : fond #F0FDFA.
- Erreur : #B91C1C (bordure du champ 2 px + message sous le champ).

## Pastilles (badges, en pilule, 14 px, 600)
- Verte (information connue) : fond #F0FDFA, texte #115E59.
- Orange (à confirmer / à faire) : fond #FFF7ED, texte #9A3412.
- Rouge (problème) : fond #FEF2F2, texte #991B1B.
- Grise (neutre) : fond #F1F5F9, texte #334155.

## Bulles d'initiales (34 px, ronde, 13,5 px, 800), une couleur par personne
#CCFBF1/#115E59 · #E0F2FE/#0369A1 · #EDE9FE/#6D28D9 · #FFEDD5/#C2410C · #FCE7F3/#BE185D · #DCFCE7/#15803D

## Composants
- Bouton principal : hauteur 32 px, fond #0F766E, texte blanc 14 px 600 (grand bouton d'appel : 42 px). Bouton secondaire : fond blanc, bordure #CBD5E1.
- Champ (saisie, liste, recherche) : hauteur 32 px, texte 14 px, arrondi 10 px, bordure 1 px #CBD5E1.
- Carte : fond blanc, bordure 1 px #E2E8F0, arrondi 16 px.
- Encadré d'information : fond #F0FDFA, bordure #99F6E4, texte #115E59, arrondi 12 px.
- Encadré d'erreur : fond #FEF2F2, bordure #FCA5A5, texte #991B1B.
- Panneau latéral à droite pour les créations, fond assombri derrière.

## Échelle de texte (demande BA du 11/12/2026, agrandie d’un cran le 13/12/2026 : aspect des sites professionnels)
Texte courant 14,5 px ; titres de page 20 px ; titres de carte 15,5 à 17 px ; boutons et champs 14 px. Tailles de texte sous 18 px : +1 px par rapport au 11/12/2026.
Les pages publiques (accueil, connexion, questionnaires des apprenants) gardent une base de 16 px.

## Coque de l'application (maquette E3 « Barre flottante »)
Jetons dans `frontend/src/index.css` : `--pri` #0F766E, `--pri-h` #115E59, `--pri-50` #F0FDFA, `--pri-100` #CCFBF1,
`--ink2` #334155, `--muted` #64748B, `--faint` #94A3B8, `--line2` #F1F5F9, `--bg` #EEF2F6, `--notif` #DC2626 (pastille de
la cloche), ombres `--sh-side`, `--sh-panel`, `--sh-card`, `--sh-card-hover`.
- Barre latérale collée au bord gauche (plus flottante depuis le 13/12/2026) : 232 px (216 px sous 1 000 px), fond blanc, trait #E2E8F0 à droite, sans arrondi ni ombre, entrées de 32 px en 14 px, toute la hauteur de la fenêtre et fixe au
  défilement. Entrée active : fond #0F766E, texte et icône blancs. « Bientôt » : grisée, pastille à contour. Compte : initiales,
  puis nom et organisme sur deux lignes. Sous 760 px : menu ouvert par le bouton ☰.
- En-tête : bande blanche de 56 px collée en haut, sur toute la largeur à droite du menu, trait #E2E8F0 dessous, sans arrondi ni ombre (13/12/2026), titre 19 px ; à gauche le titre de la page, à droite ses boutons, un
  séparateur, la cloche et le profil. Une page y place son titre et ses boutons avec `<EnTetePage>`
  (`frontend/src/components/EnTetePage.jsx`) ; sinon la carte n'affiche que la cloche et le profil.
- Contenu : toute la largeur à côté du menu, sans vide sur les côtés (demande BA du 13/12/2026) ; 16 à 18 px entre les blocs. Boutons et champs de toute l'application : 32 px de haut, 14 px, arrondi 10 px (tailles des logiciels de gestion courants, demande BA du 11/12/2026).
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
- Lien de retour « ‹ … » : 15 px, 600, #0F766E.
- Titre : 24 px, 700, à 10 px sous le lien de retour (au lieu des 28 px du titre de page).
- Lignes d’informations : 15 px, #64748B, 4 px sous le titre, 2 px entre elles ; éléments séparés par « · » (#CBD5E1).
- Onglets : 16 px sous l’en-tête, 14 px, 500, #334155 ; onglet actif #0F766E souligné de 2 px ; trait gris #E2E8F0 sous la rangée.
- Nombre d'un onglet : pastille de 20 px de haut, 13 px, 600, fond #F1F5F9 (onglet actif : fond #CCFBF1, texte #0F766E).
- Tous les onglets visibles sans barre de défilement : sur un petit écran, ils passent à la ligne.
- Contenu de l'onglet : 20 px sous les onglets.

## Grands écrans (13/12/2026)
Au-delà de 1 680 px de large, toute l'application est agrandie d'un bloc (`zoom` dans `frontend/src/index.css`) pour garder
environ 1 460 px de largeur utile. Dans le CSS, utiliser `calc(N * var(--vh))` / `calc(N * var(--vw))` au lieu de `Nvh` / `Nvw`.
