# README
Decorator based routing for Express with DI from *@diss0nance/dependency-injection*
## tsconfig
Make sure to set *experimentalDecorators* and *emitDecoratorMetadata* to **true** in *tsconfig.json*
```json
{
    "compilerOptions": {
        "experimentalDecorators": true,
        "emitDecoratorMetadata": true,       
    }
}
```

## Setup
Make yours app use the api router, and add controllers and other dependencies to it.
```typescript
import api from "@diss0nance/di-express"

const app = express()
app.use(api({
    dependencies: [
        UsersController,
        DBContext
    ]
}))
```

## Controller example
```typescript
import { Controller, Get, Next, Params, Res, Use, Post, Body, Patch, Req, Delete } from "@diss0nance/di-express"
import { NextFunction, Request, Response } from "express"

@Controller("/users")
class UsersController {

    constructor(private db: DBContext) {}

    @Use()
    middleware(@Next next: NextFunction) {
        next()
    }

    @Get()
    getUsers(@Res res: Response) {
        res.json(this.db.getStuff())
    }

    @Get(":id")
    getUserById(@Params parms: string) {
        return this.db.getStuff(parms.id)
    }

    @Get(":id/roles")
    getUserRole(@Params("id") id: number) {
        
    }

    @Post()
    createUser(@Body body: User) {

    }

    @Patch(":id") 
    editUser(@Params("id") id: number, @Req req: Request) {

    }

    @Delete(":id")
    deleteUser() { }
}
```
## Optional: Zod integration
You can pass a zod schema through the parameter decorators to verify user input.
```typescript
import { z } from "zod"

@Get(":id")
getUserById(@Params("id", z.coerce.number().int()) id: number) { }

@Post()
createUser(@Body(z.object({ name: z.string().min(1), email: z.email() })) body: User) { }
```
