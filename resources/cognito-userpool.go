package resources

import (
	"context"
	"fmt"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go/aws"                             //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/cognitoidentityprovider" //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/cognitoidentityprovider/cognitoidentityprovideriface"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/settings"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/awsutil"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const CognitoUserPoolResource = "CognitoUserPool"

func init() {
	registry.Register(&registry.Registration{
		Name:     CognitoUserPoolResource,
		Scope:    nuke.Account,
		Resource: &CognitoUserPool{},
		Lister:   &CognitoUserPoolLister{},
		Settings: []string{
			"DisableDeletionProtection",
		},
		DependsOn: []string{
			CognitoIdentityPoolResource,
			CognitoUserPoolClientResource,
			CognitoUserPoolDomainResource,
		},
	})
}

type CognitoUserPoolLister struct {
	cognitoService cognitoidentityprovideriface.CognitoIdentityProviderAPI
}

func (l *CognitoUserPoolLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	svc := l.cognitoService
	if svc == nil {
		svc = cognitoidentityprovider.New(opts.Session)
	}

	params := &cognitoidentityprovider.ListUserPoolsInput{
		MaxResults: aws.Int64(50),
	}

	for {
		output, err := svc.ListUserPoolsWithContext(ctx, params)
		if err != nil {
			return nil, err
		}

		for _, pool := range output.UserPools {
			tagResp, tagsErr := svc.ListTagsForResourceWithContext(ctx, &cognitoidentityprovider.ListTagsForResourceInput{
				ResourceArn: ptr.String(fmt.Sprintf("arn:aws:cognito-idp:%s:%s:userpool/%s", opts.Region.Name, *opts.AccountID, *pool.Id)),
			})

			if tagsErr != nil {
				logrus.WithError(tagsErr).Error("unable to get tags for userpool")
			}

			resources = append(resources, &CognitoUserPool{
				svc:  svc,
				Name: pool.Name,
				ID:   pool.Id,
				Tags: tagResp.Tags,
			})
		}

		if output.NextToken == nil {
			break
		}

		params.NextToken = output.NextToken
	}

	return resources, nil
}

type CognitoUserPool struct {
	svc      cognitoidentityprovideriface.CognitoIdentityProviderAPI
	settings *settings.Setting
	Name     *string
	ID       *string `libnuke:"uniqueKey"`
	Tags     map[string]*string
}

func (r *CognitoUserPool) Remove(ctx context.Context) error {
	if r.settings.GetBool("DisableDeletionProtection") {
		if err := r.disableDeletionProtection(ctx); err != nil {
			return err
		}
	}

	_, err := r.svc.DeleteUserPoolWithContext(ctx, &cognitoidentityprovider.DeleteUserPoolInput{UserPoolId: r.ID})
	if awsutil.IsAWSError(err, cognitoidentityprovider.ErrCodeResourceNotFoundException) {
		return nil
	}
	return err
}

func (r *CognitoUserPool) disableDeletionProtection(ctx context.Context) error {
	result, err := r.svc.DescribeUserPoolWithContext(ctx, &cognitoidentityprovider.DescribeUserPoolInput{
		UserPoolId: r.ID,
	})
	if err != nil {
		return err
	}
	if result == nil || result.UserPool == nil {
		return fmt.Errorf("no user pool in DescribeUserPool response for %s", aws.StringValue(r.ID))
	}
	pool := result.UserPool
	switch aws.StringValue(pool.DeletionProtection) {
	case "", cognitoidentityprovider.DeletionProtectionTypeInactive:
		return nil
	case cognitoidentityprovider.DeletionProtectionTypeActive:
	default:
		return fmt.Errorf("unknown deletion protection state %q", aws.StringValue(pool.DeletionProtection))
	}

	// The pinned SDK cannot represent direct SMS configurations without an SNS caller ARN.
	if pool.SmsConfiguration != nil && pool.SmsConfiguration.SnsCallerArn == nil {
		return r.disableProtectionWithoutSMSRole(ctx, "SMS configuration has no SNS caller ARN")
	}

	_, err = r.svc.UpdateUserPoolWithContext(ctx, &cognitoidentityprovider.UpdateUserPoolInput{
		UserPoolId:                  r.ID,
		DeletionProtection:          aws.String(cognitoidentityprovider.DeletionProtectionTypeInactive),
		UserAttributeUpdateSettings: pool.UserAttributeUpdateSettings,
		AutoVerifiedAttributes:      pool.AutoVerifiedAttributes,
		SmsConfiguration:            pool.SmsConfiguration,
		MfaConfiguration:            pool.MfaConfiguration,
	})
	if awsutil.IsAWSError(err, cognitoidentityprovider.ErrCodeInvalidSmsRoleTrustRelationshipException) ||
		awsutil.IsAWSError(err, cognitoidentityprovider.ErrCodeInvalidSmsRoleAccessPolicyException) {
		return r.disableProtectionWithoutSMSRole(ctx, err.Error())
	}
	return err
}

func (r *CognitoUserPool) disableProtectionWithoutSMSRole(ctx context.Context, reason string) error {
	logrus.WithField("pool", aws.StringValue(r.ID)).WithField("reason", reason).
		Warn("Disabling Cognito deletion protection without SMS configuration")
	_, err := r.svc.UpdateUserPoolWithContext(ctx, &cognitoidentityprovider.UpdateUserPoolInput{
		UserPoolId: r.ID, DeletionProtection: aws.String(cognitoidentityprovider.DeletionProtectionTypeInactive),
	})
	if err != nil {
		return fmt.Errorf("failed to disable deletion protection without SMS configuration: %w", err)
	}
	return nil
}

func (r *CognitoUserPool) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *CognitoUserPool) String() string {
	return *r.Name
}

func (r *CognitoUserPool) Settings(setting *settings.Setting) {
	r.settings = setting
}
