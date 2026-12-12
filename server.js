require('dotenv').config();

const express = require('express');
const path = require('path');
const mysql = require('mysql2/promise');
const { Client } = require('ssh2');

const app = express();
const PORT = 3000;

// 1. SSH 및 DB 설정
const sshConfig = {
    host: process.env.SSH_HOST,
    port: Number(process.env.SSH_PORT) || 22,
    username: process.env.SSH_USER,
    password: process.env.SSH_PASSWORD
};

const dbConfig = {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
};

app.use(express.static(__dirname));

// 공통 DB 연결 헬퍼 함수
function executeWithSsh(callback) {
    return new Promise((resolve, reject) => {
        const sshClient = new Client();
        sshClient.on('ready', () => {
            sshClient.forwardOut('127.0.0.1', 0, dbConfig.host, dbConfig.port, async (err, stream) => {
                if (err) {
                    sshClient.end();
                    return reject(err);
                }
                let connection;
                try {
                    connection = await mysql.createConnection({ ...dbConfig, stream });
                    const result = await callback(connection);
                    resolve(result);
                } catch (dbErr) {
                    reject(dbErr);
                } finally {
                    if (connection) await connection.end();
                    sshClient.end();
                }
            });
        }).on('error', reject).connect(sshConfig);
    });
}

// 2. 상가 데이터 조회 API
// 2. DB에서 실제 상가 데이터를 조회하는 API 라우터
app.get('/api/stores', (req, res) => {
    const sshClient = new Client();

    sshClient.on('ready', () => {
        sshClient.forwardOut('127.0.0.1', 0, dbConfig.host, dbConfig.port, async (err, stream) => {
            if (err) {
                sshClient.end();
                return res.status(500).json({ error: '포트 포워딩 실패' });
            }

            let connection;
            try {
                connection = await mysql.createConnection({ ...dbConfig, stream });
                
                // 프론트엔드에서 보낸 행정동 코드(admdCd)와 업종(category) 수신
                const { category, admdCd } = req.query;
                
                let query = 'SELECT bizes_nm, inds_lcls_nm, inds_scls_nm, admd_cd, rdnm_adr, lon, lat FROM stores WHERE 1=1';
                const params = [];

                // 행정동 필터 추가
                if (admdCd && admdCd !== '전체') {
                    query += ' AND admd_cd = ?';
                    params.push(admdCd);
                }

                // 업종 필터 추가
                if (category && category !== '전체') {
                    query += ' AND inds_lcls_nm = ?';
                    params.push(category);
                }

                query += ' LIMIT 200';

                const [rows] = await connection.execute(query, params);
                res.json({
                    totalCount: rows.length,
                    stores: rows
                });

            } catch (dbErr) {
                console.error('DB 조회 에러:', dbErr);
                res.status(500).json({ error: '데이터베이스 조회 실패' });
            } finally {
                if (connection) await connection.end();
                sshClient.end();
            }
        });
    }).on('error', (sshErr) => {
        console.error('SSH 연결 에러:', sshErr);
        res.status(500).json({ error: 'SSH 터널 연결 실패' });
    }).connect(sshConfig);
});

// 3. 유동인구 데이터 조회 API (시간대별 남성/여성 유동인구 비율 집계)
app.get('/api/population', async (req, res) => {
    try {
        const { admdCd } = req.query;
        const targetDong = admdCd || '30170520'; // 기본값: 도마1동(30170520)

        const data = await executeWithSsh(async (connection) => {
            const query = `
                SELECT 
                    gender,
                    time_code,
                    time_nm,
                    ROUND(AVG(ratio), 2) AS avg_ratio
                FROM population
                WHERE admd_cd = ?
                GROUP BY gender, time_code, time_nm
                ORDER BY CAST(time_code AS UNSIGNED) ASC
            `;
            const [rows] = await connection.execute(query, [targetDong]);
            return rows;
        });

        res.json({ admdCd: targetDong, population: data });
    } catch (err) {
        console.error('유동인구 조회 에러:', err.message);
        res.status(500).json({ error: '유동인구 데이터 조회 실패' });
    }
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'daejeon_seogu_dashboard_final.html'));
});

app.listen(PORT, () => {
    console.log(`🚀 서버 실행 중: http://localhost:${PORT}/daejeon_seogu_dashboard_final.html`);
});