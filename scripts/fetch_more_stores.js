const mysql = require('mysql2/promise');
const { Client } = require('ssh2');

// 1. 공공데이터포털 소상공인 상가정보 API 인증키
const SERVICE_KEY = '';

// 2. SSH 및 DB 설정
const sshConfig = {
    host: '',
    port: ,
    username: '',
    password: ''
};

const dbConfig = {
    host: '',
    port: ,
    user: '',
    password: '',
    database: ''
};

// 우선 수신 확인된 복수동, 둔산1동, 괴정동 + 갈마2동/가수원동 코드 보정
const TARGET_DONGS = [
    { code: '30170582', name: '갈마2동' },
    { code: '30170590', name: '가수원동' }
];

async function fetchStoresByDong(admdCd) {
    const encodedKey = SERVICE_KEY.includes('%') ? SERVICE_KEY : encodeURIComponent(SERVICE_KEY);
    const url = `https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInDong?serviceKey=${encodedKey}&pageNo=1&numOfRows=200&divId=adongCd&key=${admdCd}&type=json`;

    const response = await fetch(url);
    const json = await response.json();

    if (json.header && json.header.resultCode === '00' && json.body && json.body.items) {
        return json.body.items;
    }
    return [];
}

async function syncMoreStores() {
    const allItems = [];

    for (const dong of TARGET_DONGS) {
        console.log(`📡 ${dong.name}(${dong.code}) 상가 데이터 조회 중...`);
        try {
            const items = await fetchStoresByDong(dong.code);
            console.log(`   -> ${items.length}건 수신 완료`);
            items.forEach(item => {
                if (item.lon && item.lat) {
                    allItems.push({ ...item, fallbackCd: dong.code });
                }
            });
        } catch (err) {
            console.error(`❌ ${dong.name} API 호출 실패:`, err.message);
        }
    }

    if (allItems.length === 0) {
        console.log('⚠️ 적재할 데이터가 없습니다.');
        return;
    }

    const sshClient = new Client();
    sshClient.on('ready', () => {
        sshClient.forwardOut('127.0.0.1', 0, dbConfig.host, dbConfig.port, async (err, stream) => {
            if (err) {
                console.error('❌ 포트 포워딩 실패:', err);
                sshClient.end();
                return;
            }

            let connection;
            try {
                connection = await mysql.createConnection({ ...dbConfig, stream });

                // location(GEOMETRY) 컬럼에 POINT(lon lat) 좌표 생성하여 삽입
                const insertSql = `
                    INSERT IGNORE INTO stores 
                    (bizes_id, bizes_nm, inds_lcls_nm, inds_scls_nm, admd_cd, rdnm_adr, lon, lat, location)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ST_GeomFromText(CONCAT('POINT(', ?, ' ', ?, ')'), 4326))
                `;

                let insertedCount = 0;
                for (const item of allItems) {
                    const lon = parseFloat(item.lon);
                    const lat = parseFloat(item.lat);
                    const admdCd = (item.adongCd || item.fallbackCd).substring(0, 8);

                    const [res] = await connection.execute(insertSql, [
                        item.bizesId,
                        item.bizesNm,
                        item.indsLclsNm,
                        item.indsSclsNm,
                        admdCd,
                        item.rdnmAdr || item.lnoAdr || '',
                        lon,
                        lat,
                        lon,
                        lat
                    ]);
                    insertedCount += res.affectedRows;
                }

                console.log(`🎉 DB 추가 적재 완료! 신규 삽입: ${insertedCount}건`);

            } catch (dbErr) {
                console.error('❌ DB 적재 에러:', dbErr.message);
            } finally {
                if (connection) await connection.end();
                sshClient.end();
            }
        });
    }).on('error', (sshErr) => {
        console.error('❌ SSH 연결 에러:', sshErr.message);
    }).connect(sshConfig);
}

syncMoreStores();