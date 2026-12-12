const fs = require('fs');
const csv = require('csv-parser');
const iconv = require('iconv-lite');
const mysql = require('mysql2/promise');
const { Client } = require('ssh2');

// 1. 유동인구 CSV 파일 경로 (프로젝트 폴더 안에 CSV 파일을 넣고 파일명만 맞추세요)
const CSV_FILE_PATH = 'C:\\Users\\MinJi\\Downloads\\bigdataAnalysisProject2026-2\\project\\main\\대전광역시 서구_행정동별 시간대별 유동인구 현황_20230510.csv'; 

// 2. SSH 및 DB 설정 (server.js와 동일)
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

async function importPopulationCsv() {
    const rows = [];

    // 1단계: CSV 파일 읽기 (EUC-KR 한글 깨짐 방지 디코딩)
    console.log('📂 CSV 파일 읽는 중...');
    await new Promise((resolve, reject) => {
        fs.createReadStream(CSV_FILE_PATH)
            .pipe(iconv.decodeStream('euc-kr')) // 한글이 깨지면 'utf8'로 변경
            .pipe(csv())
            .on('data', (data) => {
                // 행정동코드 10자리에서 앞 8자리만 추출 ('3017051000' -> '30170510')
                const admdCd8 = (data['행정동코드'] || '').substring(0, 8);
                if (admdCd8) {
                    rows.push([
                        `${data['기준년']}${data['기준월']}`,
                        admdCd8,
                        data['행정동명'],
                        data['요일코드'],
                        data['요일'],
                        data['시간대코드'],
                        data['시간대'],
                        data['성별'],
                        parseFloat(data['비율']) || 0
                    ]);
                }
            })
            .on('end', resolve)
            .on('error', reject);
    });

    console.log(`✅ CSV 파싱 완료! 총 ${rows.length}건의 데이터를 적재합니다.`);

    // 2단계: SSH 터널을 통해 MariaDB에 일괄(Bulk) 적재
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
                
                // 속도를 위해 1,000건씩 묶어서 한 번에 INSERT (Bulk Insert)
                const chunkSize = 1000;
                const insertSql = `
                    INSERT INTO population (base_ym, admd_cd, dong_nm, day_code, day_nm, time_code, time_nm, gender, ratio)
                    VALUES ?
                `;

                for (let i = 0; i < rows.length; i += chunkSize) {
                    const chunk = rows.slice(i, i + chunkSize);
                    await connection.query(insertSql, [chunk]);
                    console.log(`⏳ 진행률: ${Math.min(i + chunkSize, rows.length)} / ${rows.length} 건 완료`);
                }

                console.log('🎉 유동인구 CSV 데이터 DB 적재 최종 완료!');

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

importPopulationCsv();