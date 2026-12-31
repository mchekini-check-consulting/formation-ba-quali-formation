// SCRUM-297 : document type « Règlement intérieur ». Carte des Documents types juste après les CGV (CA1) ; ligne
// « Règlement intérieur » du plan type : « Choisir dans mes modèles » marque la carte « Conseillé » et, une fois
// choisie, la ligne n'attend plus de document (CA5) ; repère Qualiopi coché dans l'onglet Documents (CA7).
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from './outils'

async function creer(requete, chemin, data) {
  const reponse = await requete.post(`/api${chemin}`, { data })
  expect(reponse.ok(), await reponse.text()).toBe(true)
  return reponse.json()
}

test('règlement intérieur : carte des documents types, « Conseillé » dans le plan type et repère Qualiopi', async ({ page }) => {
  await creerCompteParApi(page.request)

  // CA1 : juste après les CGV, « Modèle d'origine », « Dupliquer », pas « À signer »
  await page.goto('/bibliotheque/documents-types')
  const carte = page.getByRole('article', { name: 'Règlement intérieur' })
  await expect(carte).toBeVisible()
  const noms = await page.locator('article.mod-modele').evaluateAll((cartes) => cartes.map((c) => c.getAttribute('aria-label')))
  expect(noms.slice(1, 3)).toEqual(['Conditions générales de vente', 'Règlement intérieur'])
  await expect(carte.getByText('Modèle d’origine')).toBeVisible()
  await expect(carte.getByRole('button', { name: 'Dupliquer' })).toBeVisible()
  await expect(carte.getByText('À signer')).toHaveCount(0)

  // Session de test avec un apprenant
  await creerFormationBrouillon(page, 'Initiation au métier de Business Analyst')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Paul', nom: 'Garnier', email: emailUnique('paul'), statut: 'PARTICULIER' })
  const formateur = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Nadia', nom: 'Benali', email: emailUnique('nadia') })
  const session = await creer(page.request, '/sessions/', { formation: formation.id, date_debut: '2030-03-18', date_fin: '2030-03-19',
    duree_heures: '14', modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8, formateurs: [formateur.id], apprenants: [apprenant.id] })

  // CA5 : ligne « Règlement intérieur » du plan type, la carte est « Conseillé »
  await page.goto(`/sessions/${session.id}`)
  await page.getByRole('tab', { name: 'Documents' }).click()
  await page.getByRole('button', { name: 'Choisir le plan d’envoi' }).click()
  await page.getByRole('button', { name: /Partir du plan type/ }).click()
  const plan = page.getByRole('dialog', { name: 'Quels envois voulez-vous garder ?' })
  const ligne = plan.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Garder Règlement intérieur' }) })
  await ligne.getByRole('button', { name: 'Ajouter le document : Règlement intérieur' }).click()
  await ligne.getByRole('menuitem', { name: 'Choisir dans mes modèles' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Choisir dans mes modèles' })
  await fenetre.getByRole('button', { name: /^Documents types/ }).click()
  const choix = fenetre.getByRole('article', { name: 'Règlement intérieur' })
  await expect(choix.getByText('Conseillé')).toBeVisible()
  await expect(fenetre.getByRole('article', { name: 'Conditions générales de vente' }).getByText('Conseillé')).toHaveCount(0)
  await choix.getByRole('checkbox').check()
  await fenetre.getByRole('button', { name: 'Choisir' }).click()
  await expect(ligne.getByRole('button', { name: 'Ajouter le document : Règlement intérieur' })).toHaveCount(0)
  await expect(ligne.getByText('Règlement intérieur').first()).toBeVisible()

  // CA7 : les envois créés, le repère « Règlement intérieur » est coché
  await plan.getByRole('button', { name: /^Créer \d+ envois$/ }).click()
  await expect(page.getByRole('heading', { name: /Envois programmés/ })).toBeVisible()
  const envoi = page.getByRole('listitem', { name: 'Envoi « Règlement intérieur »' })
  await expect(envoi.getByText('Document à ajouter')).toHaveCount(0)
  await page.getByRole('button', { name: 'Voir les repères Qualiopi' }).click()
  const repere = page.getByRole('complementary', { name: 'Repères Qualiopi' }).getByRole('listitem').filter({ hasText: 'Règlement intérieur' })
  await expect(repere).toHaveClass(/od-present/)

  // L'envoi contient bien le document type REGLEMENT
  const { envois } = await (await page.request.get(`/api/sessions/${session.id}/envois/`)).json()
  const reglement = envois.find((e) => e.code_plan === 'REGLEMENT')
  expect(reglement.elements.map((e) => e.reference)).toEqual(['REGLEMENT'])
})
