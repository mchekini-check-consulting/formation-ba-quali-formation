// SCRUM-280 : tableau de bord (données d'exemple) : « Bonjour <prénom> », période, graphique, Qualiopi, actions ;
// rien ne déborde des cartes, ni sur grand écran ni sur ordinateur portable ; cartes et boutons atteignables au clavier.
// SCRUM-281 : taux de remplissage et de présence calculés par le serveur selon la période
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
  await expect(cartes.first()).toContainText('Chiffre d’affaires estimé')
  await expect(cartes.first()).toContainText('+21 %')

  // SCRUM-281 : nouveau compte, aucune session : « — » et « Aucune session sur la période » (RG08)
  await expect(page.getByRole('button', { name: 'Ce mois-ci' })).toHaveAttribute('aria-pressed', 'true')
  await expect(cartes.nth(1)).toHaveText(/—Taux de remplissageAucune session sur la période/)
  await expect(cartes.nth(2)).toHaveText(/—Taux de présenceAucune session sur la période/)

  // Une session de 10 places, 1 inscrit, qui finit aujourd'hui : 10 %, « Nouveau » (rien le mois dernier), provisoire
  await creerFormationBrouillon(page, 'Excel intermédiaire')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const formateur = await creer(page.request, '/formateurs/', { prenom: 'Nadia', nom: 'Benali', email: emailUnique('nadia') })
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Paul', nom: 'Garnier', email: emailUnique('paul'), statut: 'PARTICULIER' })
  await creer(page.request, '/sessions/', { formation: formation.id, date_debut: aujourdHui(), date_fin: aujourdHui(), duree_heures: '7',
    modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 10, formateurs: [formateur.id], apprenants: [apprenant.id] })
  await page.goto('/tableau-de-bord')
  await expect(cartes.nth(1)).toHaveText(/^Nouveau10%Taux de remplissageprovisoire$/)

  // Période : « Mois dernier » relit les taux (aucune session, pas provisoire) ; « Cette année » change les 3 cartes
  await page.getByRole('button', { name: 'Mois dernier' }).click()
  await expect(cartes.nth(1)).toHaveText(/—Taux de remplissageAucune session sur la période/)
  await expect(page.locator('.tdb-provisoire')).toHaveCount(0)
  await page.getByRole('button', { name: 'Cette année' }).click()
  await expect(cartes.first()).toContainText(/182\s400/)
  await expect(cartes.nth(1)).toContainText('10')

  // Graphique : « Nombre de sessions » change la courbe et le titre
  await page.getByRole('button', { name: 'Nombre de sessions' }).click()
  await expect(page.getByRole('heading', { name: 'Évolution du nombre de sessions' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Évolution du nombre de sessions' })).toContainText('prévu 9')

  await expect(page.getByRole('region', { name: 'Conformité Qualiopi' })).toContainText('75 %')
  await expect(page.getByRole('region', { name: 'Actions à traiter' }).getByRole('listitem')).toHaveCount(5)
  await page.getByRole('button', { name: 'Corriger : Envois en échec' }).click()
  await expect(page).toHaveURL(/\/tableau-de-bord$/) // ne mène encore nulle part (SCRUM-282)

  // Clavier (Tab) : la deuxième carte, puis le bouton « Corriger », reçoivent le focus avec un contour visible
  await cartes.first().focus()
  await page.keyboard.press('Tab')
  await expect(cartes.nth(1)).toBeFocused()
  expect(await cartes.nth(1).evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid')
  const corriger = page.getByRole('button', { name: 'Corriger : Envois en échec' })
  await page.getByRole('button', { name: 'Compléter : Formations incomplètes' }).focus()
  await page.keyboard.press('Tab')
  await expect(corriger).toBeFocused()
  expect(await corriger.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid')

  // Grand écran, ordinateur portable (1920 × 1080 à 125 % et 1366 px), écran plus étroit, téléphone
  for (const [largeur, hauteur] of [[1920, 1080], [1536, 740], [1366, 650], [1100, 700], [375, 740]]) {
    await page.setViewportSize({ width: largeur, height: hauteur })
    await page.waitForTimeout(300)
    expect(await debordements(page), `${largeur} px`).toEqual({ dehors: [], defilement: false })
  }
})
