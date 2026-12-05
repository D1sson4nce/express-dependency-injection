import "reflect-metadata"
import { buildModule, Injectable, Module, Type } from "@diss0nance/dependency-injection"
import { Router, NextFunction, Request, Response, RequestHandler } from "express"

const CONTROLLER_KEY = Symbol("controller-path")
const ENDPOINT_KEY = Symbol("endpoints")
const PARAMETER_KEY = Symbol("parameter")

export type ExpressMethod = "use" | "get" | "post" | "put" | "patch" | "delete" | "head" | "options"
export type ParameterTypes = "req" | "res" | "next" | "headers" | "params" | "query" | "body"

export interface ApiConfig {
    path?: string
    dependencies?: Array<Type<any> | ApiConfig>,
    controllers?: Array<Type<any> | ApiConfig>,
    middleware?: RequestHandler[]
}

export interface ControllerData {
    path: string
    middleware: RequestHandler[]
}

export type ControllerInstance = Record<string, (...args: unknown[]) => void> 

export interface Endpoint {
    method: ExpressMethod
    path: string
    key: string
    middleware: RequestHandler[]
}

export interface Parameter {
    type: ParameterTypes
    index: number
    propertyKey?: string
    schema?: Schema
}

function resolvePath(...paths: string[]) {
    return paths.map(p => `/${p}`.replace(/\/{2,}/g, "/").replace(/\/+$/g, "")).join("") || "/"
}

export function Controller(path: string = "", middleware: RequestHandler[] = []) {
    const func = Injectable({})
    return <T extends Type<any>>(constructor: T) => {
        func(constructor)
        Reflect.defineMetadata(CONTROLLER_KEY, <ControllerData>{ path: resolvePath(path), middleware }, constructor)
    }
}

function flatten(api: ApiConfig, path = "", middleware: RequestHandler[] = []): { dependency: Type<any>, path: string, middleware: RequestHandler[] }[] {
    api.dependencies = [...(api.dependencies ?? []), ...(api.controllers ?? [])]
    return api.dependencies.flatMap(d => {
        if(typeof d === "function") return { dependency: d, path, middleware: middleware }
        return flatten(d, resolvePath(path, d.path ?? ""), [...middleware, ...(d.middleware ?? [])])
    })
}

export default function api(config: ApiConfig) {
    const dependencies = flatten(config, config.path, config.middleware)
    const controllers = dependencies.filter(d => Reflect.hasOwnMetadata(CONTROLLER_KEY, d.dependency))

    const ApiModule = class {
        readonly controllers: ControllerInstance[]
        constructor(...controllers: ControllerInstance[]) { this.controllers = controllers}
    }
    Reflect.defineMetadata("design:paramtypes", controllers.map(c => c.dependency), ApiModule)
    Module({ dependencies: dependencies.map(c => c.dependency) })(ApiModule)
    
    const module = buildModule(ApiModule)
    const controllerInstances = module.controllers
    
    const router = Router()
    
    for (const [i, controller] of controllers.entries()) {
        const instance = controllerInstances[i]
        const controllerData: ControllerData = Reflect.getOwnMetadata(CONTROLLER_KEY, controller.dependency)
        if(!controllerData) continue

        const endpoints: Endpoint[] = Reflect.getOwnMetadata(ENDPOINT_KEY, controller.dependency)
        if(!endpoints) continue
        
        for (const endpoint of endpoints) {
            const path = resolvePath(controller.path, controllerData.path, endpoint.path)
            
            const middleware = [
                ...controller.middleware,
                ...controllerData.middleware,
                ...endpoint.middleware
            ]

            const types: Function[] = Reflect.getMetadata("design:paramtypes", controller.dependency.prototype, endpoint.key) ?? []
            const parameters: Parameter[] = Reflect.getOwnMetadata(PARAMETER_KEY, controller.dependency, endpoint.key) ?? []

            router[endpoint.method](path, ...middleware, async (req, res, next) => {
                try {
                    const args = resolveParams(types, parameters, req, res, next)
                    const result = await instance[endpoint.key](...args)
                    if(result !== undefined && !res.headersSent) res.send(result)
                } catch (error) {
                    next(error)
                }
            })
        }
    }

    router.use((error: any, _: Request, res: Response, next: NextFunction) => {
        if(error.message === "Schema validation failed") {
            res.status(400).json({
                error: error.message,
                source: error.source,
                issues: error.issues
            })
            return
        }
        
        next(error)
    })
    
    return router
}

function resolveParams(types: Function[], parameters: Parameter[], req: Request, res: Response, next: NextFunction) {
    return types.map((type, i) => {
        const parameter = parameters.find(p => p.index == i)
        if(!parameter) return

        switch(parameter.type) {
            case "req": return parameter.propertyKey === undefined ? req : req[<keyof Request>parameter.propertyKey];
            case "res": return parameter.propertyKey === undefined ? res : res[<keyof Response>parameter.propertyKey];
            case "next": return next;
            default: break;
        }

        const value = parameter.propertyKey === undefined ? req[parameter.type] : req[parameter.type]?.[parameter.propertyKey]

        if(!parameter.schema) return value

        const schemaParse = parameter.schema.safeParse(value)
        if(schemaParse.success) return schemaParse.data

        throw Object.assign(new Error("Schema validation failed"), {
            status: 400,
            source: parameter.type,
            issues: schemaParse.error.issues.map(i => {
                return {
                    path: i.path,
                    message: i.message
                }
            })
        })
    })
}

function methodDecorator(method: ExpressMethod) {
    return (path: string = "", middleware: RequestHandler[] = []) => (target: any, key: string, _: PropertyDescriptor) => {
        const constructor = target.constructor
        const endpoints: Endpoint[] = Reflect.getOwnMetadata(ENDPOINT_KEY, constructor) ?? []
        endpoints.push({ method, path: resolvePath(path), key, middleware })
        Reflect.defineMetadata(ENDPOINT_KEY, endpoints, constructor)
    }
}

export const Use = methodDecorator("use")
export const Get = methodDecorator("get")
export const Post = methodDecorator("post")
export const Put = methodDecorator("put")
export const Patch = methodDecorator("patch")
export const Delete = methodDecorator("delete")
export const Head = methodDecorator("head")
export const Options = methodDecorator("options")

interface ParameterDecoratorFactory {
    (target: object, key: string, index: number): void
    (schema?: Schema): (target: object, key: string, index: number) => void
    (name: string, schema?: Schema): (target: object, key: string, index: number) => void
}

interface Schema<T = unknown> {
    safeParse(value: unknown): { success: true, data: T } | { success: false, error: { issues: { path: unknown, message: unknown }[] } }
}

function parameterDecorator(type: ParameterTypes) {
    const apply = (propertyKey?: string, schema?: Schema) => (target: any, key: string, index: number) => {
        const constructor = target.constructor
        const parameters: Parameter[] = Reflect.getOwnMetadata(PARAMETER_KEY, constructor, key) ?? []
        parameters.push({ type, index, propertyKey, schema })
        Reflect.defineMetadata(PARAMETER_KEY, parameters, constructor, key)
    }

    return ((...args: any[]) => {
        if(typeof args[2] === "number") {
            return apply(undefined, undefined)(args[0], args[1], args[2])
        }

        const name = typeof args[0] === "string" ? args[0]: undefined
        const schema = args.find(a => typeof a === "object" && a !== null && typeof (a as Schema).safeParse === "function")
        return apply(name, schema)
    }) as ParameterDecoratorFactory
}

export const Req = parameterDecorator("req")
export const Res = parameterDecorator("res")
export const Next = parameterDecorator("next")()
export const Headers = parameterDecorator("headers")
export const Params = parameterDecorator("params")
export const Query = parameterDecorator("query")
export const Body = parameterDecorator("body")