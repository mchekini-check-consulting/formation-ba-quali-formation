import { FormulaireOrganisme } from './FormulaireOrganisme'

const BLOCS = [{
  titre: 'Informations légales', texte: 'Reprises de votre première connexion.',
  champs: [
    { nom: 'siret', libelle: 'SIRET', requis: 'Le SIRET est obligatoire', lectureSeule: true,
      aide: 'Le SIRET identifie votre centre : pour le changer, contactez le support.' },
    { nom: 'raison_sociale', libelle: 'Raison sociale', requis: 'La raison sociale est obligatoire', max: 255 },
    { nom: 'adresse', libelle: 'Adresse', requis: 'L’adresse est obligatoire', large: true, max: 500 },
    { nom: 'numero_declaration_activite', libelle: 'N° de déclaration d’activité', aide: '11 chiffres', max: 14 },
    { nom: 'region_nda', libelle: 'Région du NDA', max: 100 },
    { nom: 'ville_signature', libelle: 'Ville de signature', aide: 'Utilisée dans « Fait à … »', max: 100 },
  ],
}]

// Barre de progression : informations utiles aux documents (identité, contacts, conditions de vente) remplies
function Progression({ etat }) {
  if (!etat) return null
  const complet = etat.pourcentage === 100
  return (
    <section className="card par-carte org-progression">
      <div className="org-progression-tete">
        <b id="org-progression-titre">Profil du centre complété à {etat.pourcentage} %</b>
      </div>
      <div className="org-barre" role="progressbar" aria-labelledby="org-progression-titre" aria-valuemin={0} aria-valuemax={100}
           aria-valuenow={etat.pourcentage}>
        <span style={{ width: `${etat.pourcentage}%` }} />
      </div>
      <p className="par-hint">{complet ? 'Tout est complet.' : 'Complétez les rubriques marquées d’un point orange pour des documents conformes.'}</p>
    </section>
  )
}

const LOGO = (
  <section className="card par-carte" aria-labelledby="org-logo-titre">
    <div className="par-carte-tete">
      <h3 id="org-logo-titre">Logo <span className="nav-badge">Bientôt</span></h3>
      <p className="par-hint">Affiché en haut de vos documents.</p>
    </div>
    <div className="org-logo"><b>LOGO</b> · Le dépôt du logo arrive dans une prochaine version.</div>
  </section>
)

// SCRUM-304 : rubrique « Identité du centre » : informations légales saisies à la première connexion (le SIRET n'est
// pas modifiable), logo (bientôt), et la barre de progression du profil du centre
export function CarteIdentite() {
  return <FormulaireOrganisme section="identite" blocs={BLOCS} entete={(etat) => <Progression etat={etat} />} apres={LOGO} />
}
