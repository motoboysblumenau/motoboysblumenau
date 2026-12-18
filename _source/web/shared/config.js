export const firebaseConfig = {
  apiKey: 'AIzaSyAlUrhrnhXRQPV9IyfK0LSSVoZVQbfBJuo',
  authDomain: 'motoboys-blumenau-aa9b0.firebaseapp.com',
  projectId: 'motoboys-blumenau-aa9b0',
  storageBucket: 'motoboys-blumenau-aa9b0.firebasestorage.app',
  messagingSenderId: '584750631482',
  appId: '1:584750631482:web:6ca081bb96d8492a33c303',
};

export const BRAND = {
  name: 'Motoboys Blumenau',
  courierName: 'Henrique',
  whatsapp: '5547920005660',
  site: 'https://www.motoboysblumenau.com.br',
};

// Mapa gratuito, sem chave: OpenFreeMap (tiles vetoriais do OpenStreetMap)
export const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
// Centro padrão: Blumenau/SC
export const DEFAULT_CENTER = [-49.0661, -26.9194];

// Mesma fórmula de preço usada no orçamento do site
export const PRICING = {
  gasolinePrice: 6.25,
  kmPerLiter: 30,
  maintenancePerKm: 0.25,
  operationalPerKm: 1.2,
  minimumPrice: 8,
};

export function trackingUrl(token) {
  return `${BRAND.site}/rastreio/?c=${encodeURIComponent(token)}`;
}
