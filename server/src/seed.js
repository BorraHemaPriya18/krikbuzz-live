import { config } from './config.js';
import { hashPassword } from './auth.js';

export const SEED_MATCHES = [
  {
    id: 'demo',
    title: 'Mumbai Mavericks vs Bengaluru Blazers',
    format: 'T20 Blitz (6 Ov)',
    venue: 'Wankhede Stadium, Mumbai',
    oversPerInnings: config.demoOversPerInnings,
    tossText: 'Mumbai Mavericks won the toss and elected to bat first',
    isDemo: true,
    team1: {
      name: 'Mumbai Mavericks',
      short: 'MUM',
      color: '#2563eb',
      players: [
        'Rohit Verma',
        'Ishan Kulkarni',
        'Suryansh Yadav',
        'Tilak Menon',
        'Hardik Deshmukh',
        'Kieron Nair',
        'Ravish Jadeja',
        'Arjun Chahar',
        'Jasprit Rao',
        'Trent Fernandez',
        'Piyush Sharma',
      ],
    },
    team2: {
      name: 'Bengaluru Blazers',
      short: 'BLR',
      color: '#e11d48',
      players: [
        'Virat Rathore',
        'Faf Dcosta',
        'Rajat Patidar',
        'Glenn Mathews',
        'Dinesh Iyer',
        'Cameron Reid',
        'Krunal Gowda',
        'Harshal Reddy',
        'Mohammed Siraj',
        'Yash Dayal',
        'Josh Hazlewood',
      ],
    },
  },
  {
    id: 'ind-aus',
    title: 'India XI vs Australia XI',
    format: 'T20 International',
    venue: 'Narendra Modi Stadium, Ahmedabad',
    oversPerInnings: 20,
    tossText: 'India XI won the toss and chose to bat first',
    isDemo: false,
    team1: {
      name: 'India XI',
      short: 'IND',
      color: '#0ea5e9',
      players: [
        'Shubman Gill',
        'Yashasvi Jaiswal',
        'Suryakumar Yadav',
        'Rishabh Pant',
        'Rinku Singh',
        'Hardik Pandya',
        'Axar Patel',
        'Kuldeep Yadav',
        'Jasprit Bumrah',
        'Arshdeep Singh',
        'Mohammed Shami',
      ],
    },
    team2: {
      name: 'Australia XI',
      short: 'AUS',
      color: '#eab308',
      players: [
        'Travis Head',
        'Mitchell Marsh',
        'Josh Inglis',
        'Glenn Maxwell',
        'Marcus Stoinis',
        'Tim David',
        'Matthew Wade',
        'Pat Cummins',
        'Mitchell Starc',
        'Adam Zampa',
        'Josh Hazlewood',
      ],
    },
  },
];

export function seedDatabase(db) {
  // Seed admin user
  if (!db.getUserByEmail(config.adminEmail)) {
    db.createUser({
      email: config.adminEmail,
      passwordHash: hashPassword(config.adminPassword),
      name: 'Match Admin',
      role: 'admin',
    });
  }

  // Seed demo fan user
  if (!db.getUserByEmail(config.fanEmail)) {
    db.createUser({
      email: config.fanEmail,
      passwordHash: hashPassword(config.fanPassword),
      name: 'Aarav Fan',
      role: 'fan',
    });
  }

  // Seed matches
  for (const m of SEED_MATCHES) {
    db.upsertMatch(m);
  }
}
