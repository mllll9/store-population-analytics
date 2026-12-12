const express = require('express');
const path = require('path');
const mysql = require('mysql2/promise');
const { Client } = require('ssh2');

const app = express();
const PORT = 3000;

// 1. SSH 및 DB 설정 (sync_stores.js와 동일하게 입력)
const sshConfig = {
    host: 'erangsoft.com',
    port: 22,
    username: 'studentssh',
    password: 'jukbino1'
};

const dbConfig = {
    host: '127.0.0.1',
    port: 3306,
    user: 's2389042',
    password: 'pw2389042',
    database: 'db2389042'
};

// 정적 HTML 파일 서빙
app.use(express.static(__dirname));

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
                
                // 프론트엔드에서 보낸 행정동 코드나 업종 필터 수신
                const { category } = req.query;
                
                let query = 'SELECT bizes_nm, inds_lcls_nm, inds_scls_nm, rdnm_adr, lon, lat FROM stores WHERE 1=1';
                const params = [];

                // 업종 필터가 전체가 아닐 경우 조건 추가
                if (category && category !== '전체') {
                    query += ' AND inds_lcls_nm = ?';
                    params.push(category);
                }

                // 지도가 너무 느려지지 않도록 우선 최대 100개까지 조회
                query += ' LIMIT 100';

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

app.listen(PORT, () => {
    console.log(`🚀 서버 실행 중: http://localhost:${PORT}/daejeon_seogu_dashboard_final.html`);
});