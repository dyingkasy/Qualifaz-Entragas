
import { Driver, Company } from './types';

export const INITIAL_DRIVERS: Driver[] = [];

export const INITIAL_COMPANIES: Company[] = [
  {
    id: 'default_store',
    name: 'Minha Loja Principal',
    isActive: true,
    address: 'Rua Principal, 100 - Centro',
    integrations: [
      {
        provider: 'IFOOD',
        status: 'DISCONNECTED',
        isEnabled: false,
        credentials: {
          merchantId: ''
        }
      },
      {
        provider: 'KEETA',
        status: 'DISCONNECTED',
        isEnabled: false,
        credentials: {
          storeId: '',
          apiToken: ''
        }
      },
      {
        provider: '99FOOD',
        status: 'DISCONNECTED',
        isEnabled: false,
        credentials: {
          appId: '',
          appSecret: '',
          storeId: ''
        }
      },
      {
        provider: 'ANOTAAI',
        status: 'DISCONNECTED',
        isEnabled: false,
        credentials: {
          apiToken: ''
        }
      }
    ]
  }
];
