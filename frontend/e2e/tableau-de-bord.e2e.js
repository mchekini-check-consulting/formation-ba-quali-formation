// SCRUM-280 : tableau de bord (données d'exemple) : « Bonjour <prénom> », période, graphique, Qualiopi, actions ;
// rien ne déborde des cartes, ni sur grand écran ni sur ordinateur portable ; cartes et boutons atteignables au clavier.
// SCRUM-281 : taux de remplissage et de présence calculés par le serveur selon la période
// SCRUM-300 : chiffre d'affaires HT calculé à partir des factures (nouveau compte : aucune facture)
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from './outils'

const aujourdHui = () => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date())
async function creer(requete, chemin, data) {
  const reponse = await requete.post(`/api${chemin}`, { data })
  expect(reponse.ok(), await reponse.text()).toBe(true)
  return reponse.json()
}

// Éléments sortis de leur carte, et défilement horizontal de la page
const debordements = (page) => page.evaluate(() => {
  const dehors = []
  for (const c of document.querySelectorAll('.tdb-carte,.tdb-bloc,.tdb-action,.tdb-qualiopi')) {
    const r = c.getBoundingClientRect()
    for (const e of c.querySelectorAll('*')) {
      const q = e.getBoundingClientRect()
      if (q.width && (q.right > r.right + 0.5 || q.left < r.left - 0.5)) dehors.push(e.className?.baseVal ?? e.className)
    }
  }
  return { dehors, defilement: document.documentElement.scrollWidth > document.documentElement.clientWidth }
})

test('tableau de bord : période, graphique, Qualiopi et actions ; rien ne déborde ; clavier', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/tableau-de-bord')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Bonjour/)
  const cartes = page.getByRole('region', { name: 'Chiffres clés' }).getByRole('article')
  await expect(cartes).toHaveCount(3)
  // SCRUM-300 : nouveau compte, aucune facture : « — » et « Aucune facture sur la période »
  await expect(cartes.first()).toHaveText(/—Chiffre d’affaires HTAucune facture sur la période/)

  // SCRUM-281 : nouveau compte, aucune session : « — » et « Aucune session sur la période » (RG08)
  await expect(page.getByRole('button', { name: 'Ce mois-ci' })).toHaveAttribute('aria-pressed', 'true')
  await expect(cartes.nth(1)).toHaveText(/—Taux de remplissageAucune session sur la période/)
  await expect(cartes.nth(2)).toHaveText(/—Taux de présenceAucune session sur la période/)
  // SCRUM-282 : aucune action : « Tout est à jour », total 0
  const actions = page.getByRole('region', { name: 'Actions à traiter' })
  await expect(actions.getByText('Tout est à jour')).toBeVisible()
  await expect(actions.locator('.tdb-total')).toHaveText('0')

  // Une session de 10 places, 1 inscrit, qui finit aujourd'hui : 10 %, « Nouveau » (rien le mois dernier), provisoire
  await creerFormationBrouillon(page, 'Excel intermédiaire')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const formateur = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Nadia', nom: 'Benali', email: emailUnique('nadia') })
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Paul', nom: 'Garnier', email: emailUnique('paul'), statut: 'PARTICULIER' })
  const session = await creer(page.request, '/sessions/', { formation: formation.id, date_debut: aujourdHui(), date_fin: aujourdHui(), duree_heures: '7',
    modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 10, formateurs: [formateur.id], apprenants: [apprenant.id] })
  await page.goto('/tableau-de-bord')
  await expect(cartes.nth(1)).toHaveText(/^Nouveau10%Taux de remplissageprovisoire$/)

  // Période : « Mois dernier » relit les taux (aucune session, pas provisoire) ; « Cette année » change les 3 cartes
  await page.getByRole('button', { name: 'Mois dernier' }).click()
  await expect(cartes.nth(1)).toHaveText(/—Taux de remplissageAucune session sur la période/)
  await expect(page.locator('.tdb-provisoire')).toHaveCount(0)
  await page.getByRole('button', { name: 'Cette année' }).click()
  await expect(cartes.nth(1)).toContainText('10')
  await expect(cartes.first()).toHaveText(/—Chiffre d’affaires HTAucune facture sur la période/)

  // SCRUM-300 : courbe du chiffre d'affaires lue sur le serveur : 6 mois, à 0 € sans facture
  const courbeCa = page.getByRole('img', { name: 'Évolution du chiffre d’affaires' })
  await expect(courbeCa.locator('.tdb-mois')).toHaveCount(6)
  await expect(courbeCa.locator('.tdb-valeur').first()).toHaveText('0 k€')

  // Graphique : « Nombre de sessions » change la courbe et le titre
  await page.getByRole('button', { name: 'Nombre de sessions' }).click()
  await expect(page.getByRole('heading', { name: 'Évolution du nombre de sessions' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Évolution du nombre de sessions' })).toContainText('prévu 9')

  // SCRUM-283 : nouveau compte, une formation en brouillon : aucune preuve, 0 %, « À renforcer », pas de formation incomplète
  const qualiopi = page.getByRole('region', { name: 'Conformité Qualiopi' })
  await expect(qualiopi.locator('.tdb-anneau-texte')).toHaveText('0 %conforme')
  await expect(qualiopi.locator('.tdb-etiquette')).toHaveText('À renforcer')
  await expect(qualiopi).toContainText('0indicateurs validés sur 32')
  await expect(qualiopi).toContainText('32indicateurs à compléter')
  await expect(page.locator('.tdb-incompletes')).toHaveCount(0)
  // SCRUM-282 : la session commence aujourd'hui avec 1 inscrit sur 10 places : « 1 Session peu remplie » (RG45)
  await expect(actions.getByRole('listitem')).toHaveText(['1Session peu remplieMoins de la moitié des places prisesVoir'])
  await expect(actions.locator('.tdb-total')).toHaveText('1')

  // Clavier (Tab) : la deuxième carte, puis le bouton « Voir » de l'action, reçoivent le focus avec un contour visible
  await cartes.first().focus()
  await page.keyboard.press('Tab')
  await expect(cartes.nth(1)).toBeFocused()
  expect(await cartes.nth(1).evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid')
  const voir = page.getByRole('button', { name: 'Voir : Session peu remplie' })
  await page.getByRole('button', { name: 'Nombre de sessions' }).focus()
  await page.keyboard.press('Tab')
  await expect(voir).toBeFocused()
  expect(await voir.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid')

  // Grand écran, ordinateur portable (1920 × 1080 à 125 % et 1366 px), écran plus étroit, téléphone
  for (const [largeur, hauteur] of [[1920, 1080], [1536, 740], [1366, 650], [1100, 700], [375, 740]]) {
    await page.setViewportSize({ width: largeur, height: hauteur })
    await page.waitForTimeout(300)
    expect(await debordements(page), `${largeur} px`).toEqual({ dehors: [], defilement: false })
  }

  // RG12 : une seule session concernée : « Voir » ouvre directement sa fiche, sur l'Aperçu
  await page.setViewportSize({ width: 1366, height: 768 })
  await voir.click()
  await expect(page).toHaveURL(new RegExp(`/sessions/${session.id}$`))
  await expect(page.getByRole('tab', { name: 'Aperçu' })).toHaveAttribute('aria-selected', 'true')
})

// SCRUM-280 (corrections) : au-dessus de 1180 px, le tableau de bord tient sur un seul écran : la page ne défile pas,
// rien n'est coupé (seule la liste des actions peut défiler dans son bloc) ; le graphique suit la taille de la fenêtre
const surUnEcran = (page) => page.evaluate(() => {
  const d = document.documentElement
  const coupes = [...document.querySelectorAll('.tdb-grille *')]
    .filter((e) => !e.closest('.tdb-actions .tdb-liste'))
    .filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && (r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5) })
  const dessin = document.querySelector('.tdb-graphique-dessin').getBoundingClientRect()
  const etiquettes = [...document.querySelectorAll('.tdb-courbe .tdb-mois')].map((t) => t.getBoundingClientRect().height)
  return { defilementVertical: d.scrollHeight > d.clientHeight, defilementHorizontal: d.scrollWidth > d.clientWidth,
    coupes: coupes.length, hauteurGraphique: Math.round(dessin.height), etiquettes: Math.min(...etiquettes) }
})

// Demande BA du 15/12/2026 : affichage plus petit sur grand écran (1 900 px : 88 %) ; il tient toujours sur un écran
test('le tableau de bord tient sur un seul écran en 1366 × 768, 1900 × 1000 et 1920 × 1080', async ({ page }) => {
  await creerCompteParApi(page.request)
  const hauteurs = []
  for (const [largeur, hauteur] of [[1366, 768], [1900, 1000], [1920, 1080]]) {
    await page.setViewportSize({ width: largeur, height: hauteur })
    await page.goto('/tableau-de-bord')
    await expect(page.getByRole('region', { name: 'Actions à traiter' }).getByText('Tout est à jour')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Chiffres clés' }).getByRole('article').nth(1)).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('.tdb-courbe .tdb-mois')).toHaveCount(6) // SCRUM-300 : courbe lue sur le serveur
    await page.waitForTimeout(300) // le graphique se redessine à la taille de son cadre
    const mesure = await surUnEcran(page)
    expect(mesure, `${largeur} × ${hauteur}`).toMatchObject({ defilementVertical: false, defilementHorizontal: false, coupes: 0 })
    expect(mesure.etiquettes, 'mois du graphique lisibles').toBeGreaterThanOrEqual(11)
    // Tout est visible : la dernière action et le bas du graphique
    await expect(page.getByRole('region', { name: 'Actions à traiter' }).getByText('Tout est à jour')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.tdb-courbe .tdb-mois').last()).toBeInViewport({ ratio: 1 })
    hauteurs.push(mesure.hauteurGraphique)
  }
  expect(hauteurs.at(-1)).toBeGreaterThan(hauteurs[0]) // le graphique s'agrandit avec la fenêtre
})
