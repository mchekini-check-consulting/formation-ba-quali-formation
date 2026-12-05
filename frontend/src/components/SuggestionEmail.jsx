// Complément SCRUM-208 : suggestion de correction d'une adresse e-mail (faute de frappe probable)
import './suggestionEmail.css'
// « Vouliez-vous dire claire@gmail.com ? » : un clic remplace l'adresse saisie
export default function SuggestionEmail({ suggestion, onChoisir }) {
  if (!suggestion) return null
  return (
    <span className="app-suggestion">
      Vouliez-vous dire <button type="button" className="app-suggestion-lien" onClick={onChoisir}>{suggestion}</button> ?
    </span>
  )
}
