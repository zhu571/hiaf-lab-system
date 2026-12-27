FROM docker.m.daocloud.io/library/python:3.11-slim

# asyncua 3.x requires ua.NodeId objects in get_node(); the IOC passes NodeId strings.
# Pin the asyncua 1.x API used by hiaf_ioc_final.py so image rebuilds stay compatible.
RUN pip install -i https://pypi.tuna.tsinghua.edu.cn/simple \
    caproto "asyncua==1.1.5" aiosqlite influxdb-client aiohttp

WORKDIR /app
COPY hiaf_config.py hiaf_storage.py a5_safety.py hiaf_ioc_final.py ./

EXPOSE 5064 5080
CMD ["python", "hiaf_ioc_final.py"]
